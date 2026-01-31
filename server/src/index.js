import express from 'express';
import http from 'http';
import { Server } from 'socket.io';
import fs from 'fs';
import path from 'path';

const app = express();
const server = http.createServer(app);
const io = new Server(server, {
  cors: {
    origin: '*'
  }
});

const PORT = process.env.PORT || 3000;

const evolutionDataPath = path.join(process.cwd(), 'data', 'evolutionFamilies.json');
const evolutionFamilies = JSON.parse(fs.readFileSync(evolutionDataPath, 'utf-8'));
const pokedexDataPath = path.join(process.cwd(), 'src', 'pokedex.json');
const pokedex = JSON.parse(fs.readFileSync(pokedexDataPath, 'utf-8'));

const rooms = new Map();
const recentFusionCache = [];
const CACHE_LIMIT = 10;

const ROLE_ORDER = ['mastermind', 'witness', 'artist', 'guesser'];

const normalizeName = (name) =>
  name
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '')
    .trim();

const getEvolutionFamily = (name) => {
  const normalized = normalizeName(name);
  return evolutionFamilies[normalized] || [];
};

const calculateScore = (correctA, correctB, guessA, guessB) => {
  const normalizedCorrectA = normalizeName(correctA);
  const normalizedCorrectB = normalizeName(correctB);
  const normalizedGuessA = normalizeName(guessA);
  const normalizedGuessB = normalizeName(guessB);

  const exactMatches = [normalizedGuessA, normalizedGuessB].filter(
    (guess) => guess === normalizedCorrectA || guess === normalizedCorrectB
  ).length;

  const inEvoLine = (guess, correct) => {
    const family = getEvolutionFamily(correct);
    return family.includes(normalizeName(guess));
  };

  const guessAInA = inEvoLine(normalizedGuessA, normalizedCorrectA);
  const guessAInB = inEvoLine(normalizedGuessA, normalizedCorrectB);
  const guessBInA = inEvoLine(normalizedGuessB, normalizedCorrectA);
  const guessBInB = inEvoLine(normalizedGuessB, normalizedCorrectB);

  if (exactMatches === 2) {
    return 5;
  }

  if (exactMatches === 1) {
    const otherGuess = normalizedGuessA === normalizedCorrectA || normalizedGuessA === normalizedCorrectB
      ? normalizedGuessB
      : normalizedGuessA;
    const otherInEvo = inEvoLine(otherGuess, normalizedCorrectA) || inEvoLine(otherGuess, normalizedCorrectB);
    return otherInEvo ? 3 : 2;
  }

  const bothInEvo = (guessAInA || guessAInB) && (guessBInA || guessBInB);
  if (bothInEvo) {
    return 3;
  }

  const oneInEvo = guessAInA || guessAInB || guessBInA || guessBInB;
  if (oneInEvo) {
    return 1;
  }

  return 0;
};

const createRoomCode = () => {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let code = '';
  for (let i = 0; i < 4; i += 1) {
    code += alphabet[Math.floor(Math.random() * alphabet.length)];
  }
  return code;
};

const getRoomState = (room) => ({
  code: room.code,
  hostId: room.hostId,
  players: room.players.map((player) => ({
    id: player.id,
    name: player.name,
    score: player.score,
    connected: player.connected
  })),
  spectators: room.spectators.map((spectator) => ({
    id: spectator.id,
    name: spectator.name,
    connected: spectator.connected
  })),
  phase: room.phase,
  round: room.round,
  roleMap: room.roleMap,
  mastermindData: room.mastermindData,
  drawing: room.drawing,
  guess: room.guess,
  reveal: room.reveal,
  voteCounts: room.voteCounts,
  chatPausedForGuesser: room.chatPausedForGuesser,
  chatGuesserId: room.chatGuesserId
});

const assignRoles = (room) => {
  const rotation = (room.round - 1) % ROLE_ORDER.length;
  const rotatedRoles = ROLE_ORDER.slice(rotation).concat(ROLE_ORDER.slice(0, rotation));
  room.roleMap = {};
  room.players.forEach((player, index) => {
    room.roleMap[player.id] = rotatedRoles[index];
  });
};

const broadcastRoom = (room) => {
  room.voteCounts = Array.from(room.kickVotes.entries()).reduce((acc, [targetId, voters]) => {
    acc[targetId] = voters.size;
    return acc;
  }, {});
  room.chatPausedForGuesser = ['witness', 'drawing', 'guessing'].includes(room.phase);
  room.chatGuesserId = Object.entries(room.roleMap).find(([, role]) => role === 'guesser')?.[0] || null;
  io.to(room.code).emit('roomUpdate', getRoomState(room));
};

const createPlayerId = () => `player_${Math.random().toString(36).slice(2, 10)}`;

const getPlayerBySocket = (room, socketId) =>
  room.players.find((player) => player.socketId === socketId);

const getSpectatorBySocket = (room, socketId) =>
  room.spectators.find((spectator) => spectator.socketId === socketId);

const normalizeNameValue = (value) => value.trim().toLowerCase();

const removeVotesForPlayer = (room, playerId) => {
  room.kickVotes.delete(playerId);
  room.kickVotes.forEach((voters) => {
    voters.delete(playerId);
  });
};

const sendChatHistory = (socket, room, participant) => {
  socket.emit('chatHistory', room.chatMessages);
  participant.lastChatSeen = room.chatMessages.length
    ? room.chatMessages[room.chatMessages.length - 1].id
    : 0;
};

const deliverChatMessage = (room, message) => {
  const guesserId = room.chatGuesserId;
  const guesser = room.players.find((player) => player.id === guesserId);
  if (room.chatPausedForGuesser && guesser?.socketId) {
    io.to(room.code).except(guesser.socketId).emit('chatMessage', message);
  } else {
    io.to(room.code).emit('chatMessage', message);
  }
  room.players.forEach((player) => {
    if (!room.chatPausedForGuesser || player.id !== guesserId) {
      player.lastChatSeen = message.id;
    }
  });
  room.spectators.forEach((spectator) => {
    spectator.lastChatSeen = message.id;
  });
};

const cacheFusion = (fusion) => {
  recentFusionCache.unshift(fusion.imageUrl);
  if (recentFusionCache.length > CACHE_LIMIT) {
    recentFusionCache.pop();
  }
};

const getRandomId = () => Math.floor(Math.random() * 501) + 1;

const buildFusionUrls = (x, y) => ({
  urlXY: `https://cdn.jsdelivr.net/gh/fusiondex-org/infinite-fusion-graphics/custom/${x}.${y}.png`,
  urlYX: `https://cdn.jsdelivr.net/gh/fusiondex-org/infinite-fusion-graphics/custom/${y}.${x}.png`
});

const checkImageExists = async (url) => {
  try {
    const response = await fetch(url, { method: 'HEAD' });
    return response.ok;
  } catch (error) {
    return false;
  }
};

const fetchRandomFusionPair = async (maxAttempts = 10) => {
  for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
    const x = getRandomId();
    let y = getRandomId();
    while (y === x) {
      y = getRandomId();
    }
    const { urlXY, urlYX } = buildFusionUrls(x, y);
    const [existsXY, existsYX] = await Promise.all([
      checkImageExists(urlXY),
      checkImageExists(urlYX)
    ]);
    if (!existsXY || !existsYX) {
      continue;
    }
    if (recentFusionCache.includes(urlXY) || recentFusionCache.includes(urlYX)) {
      continue;
    }
    cacheFusion({ imageUrl: urlXY });
    cacheFusion({ imageUrl: urlYX });
    return {
      x,
      y,
      nameX: pokedex[String(x)] || `#${x}`,
      nameY: pokedex[String(y)] || `#${y}`,
      urlXY,
      urlYX
    };
  }
  throw new Error('Unable to find available fusion sprites.');
};

const normalizeFusionEntry = (fusion) => {
  if (!fusion) {
    return fusion;
  }
  const headId = fusion.headId ?? fusion.x;
  const bodyId = fusion.bodyId ?? fusion.y;
  if (!headId || !bodyId) {
    return fusion;
  }
  const headName = pokedex[String(headId)] || `#${headId}`;
  const bodyName = pokedex[String(bodyId)] || `#${bodyId}`;
  return {
    ...fusion,
    headId,
    bodyId,
    head: headName,
    body: bodyName,
    label: `${headName} + ${bodyName}`
  };
};

io.on('connection', (socket) => {
  socket.on('createRoom', ({ name }) => {
    const code = createRoomCode();
    const playerId = createPlayerId();
    const room = {
      code,
      hostId: playerId,
      players: [
        {
          id: playerId,
          socketId: socket.id,
          name,
          score: 0,
          connected: true,
          lastChatSeen: 0
        }
      ],
      spectators: [],
      phase: 'lobby',
      round: 0,
      roleMap: {},
      mastermindData: {
        fusions: [],
        selectedFusion: null,
        crimeDescription: ''
      },
      drawing: {
        strokes: [],
        snapshot: null,
        locked: false
      },
      guess: {
        guesses: [],
        pointsAwarded: 0
      },
      reveal: {
        correct: null
      },
      timers: {},
      kickVotes: new Map(),
      kickedIds: new Set(),
      kickedNames: new Set(),
      voteCounts: {},
      chatMessages: [],
      chatPausedForGuesser: false,
      chatGuesserId: null,
      chatMessageId: 0
    };
    rooms.set(code, room);
    socket.join(code);
    socket.emit('playerIdentity', { playerId });
    sendChatHistory(socket, room, room.players[0]);
    broadcastRoom(room);
  });

  socket.on('joinRoom', ({ code, name, playerId }) => {
    const room = rooms.get(code);
    if (!room) {
      socket.emit('errorMessage', 'Room not found.');
      return;
    }
    const normalizedName = normalizeNameValue(name);
    if (room.kickedIds.has(playerId) || room.kickedNames.has(normalizedName)) {
      socket.emit('kicked', 'You were kicked from this lobby. Choose a new name to rejoin.');
      return;
    }

    // Reconnect flow: restore player by stable playerId and keep their role.
    const existingPlayerById = playerId
      ? room.players.find((player) => player.id === playerId)
      : null;
    if (existingPlayerById) {
      existingPlayerById.socketId = socket.id;
      existingPlayerById.connected = true;
      socket.join(code);
      socket.emit('playerIdentity', { playerId: existingPlayerById.id });
      sendChatHistory(socket, room, existingPlayerById);
      broadcastRoom(room);
      return;
    }

    // Prevent duplicate names in the same lobby to avoid identity conflicts.
    const duplicateName = room.players.find(
      (player) => normalizeNameValue(player.name) === normalizedName
    );
    if (duplicateName) {
      socket.emit('errorMessage', 'That name is already taken in this lobby.');
      return;
    }

    if (room.players.length >= 4) {
      socket.emit('errorMessage', 'Room already has 4 players.');
      return;
    }

    const newPlayerId = playerId || createPlayerId();
    room.players.push({
      id: newPlayerId,
      socketId: socket.id,
      name,
      score: 0,
      connected: true,
      lastChatSeen: 0
    });
    socket.join(code);
    socket.emit('playerIdentity', { playerId: newPlayerId });
    sendChatHistory(socket, room, room.players[room.players.length - 1]);
    broadcastRoom(room);
  });

  socket.on('joinSpectator', ({ code, name, spectatorId }) => {
    const room = rooms.get(code);
    if (!room) {
      socket.emit('errorMessage', 'Room not found.');
      return;
    }
    const normalizedName = normalizeNameValue(name);
    if (room.kickedNames.has(normalizedName)) {
      socket.emit('kicked', 'You were kicked from this lobby. Choose a new name to rejoin.');
      return;
    }
    const existingSpectator = spectatorId
      ? room.spectators.find((spectator) => spectator.id === spectatorId)
      : null;
    if (existingSpectator) {
      existingSpectator.socketId = socket.id;
      existingSpectator.connected = true;
      socket.join(code);
      socket.emit('spectatorIdentity', { spectatorId: existingSpectator.id });
      sendChatHistory(socket, room, existingSpectator);
      broadcastRoom(room);
      return;
    }
    const duplicateName = room.players.some(
      (player) => normalizeNameValue(player.name) === normalizedName
    ) || room.spectators.some(
      (spectator) => normalizeNameValue(spectator.name) === normalizedName
    );
    if (duplicateName) {
      socket.emit('errorMessage', 'That name is already taken in this lobby.');
      return;
    }
    const newSpectatorId = spectatorId || createPlayerId();
    const spectator = {
      id: newSpectatorId,
      socketId: socket.id,
      name,
      connected: true,
      lastChatSeen: 0
    };
    room.spectators.push(spectator);
    socket.join(code);
    socket.emit('spectatorIdentity', { spectatorId: newSpectatorId });
    sendChatHistory(socket, room, spectator);
    broadcastRoom(room);
  });

  socket.on('startRound', () => {
    const room = Array.from(rooms.values()).find((value) =>
      value.players.some((player) => player.socketId === socket.id)
    );
    if (!room) {
      socket.emit('errorMessage', 'Only the host can start rounds.');
      return;
    }
    const requestingPlayer = getPlayerBySocket(room, socket.id);
    if (!requestingPlayer || room.hostId !== requestingPlayer.id) {
      socket.emit('errorMessage', 'Only the host can start rounds.');
      return;
    }
    const connectedPlayers = room.players.filter((player) => player.connected);
    if (connectedPlayers.length < 4) {
      socket.emit('errorMessage', 'Need 4 players to start.');
      return;
    }
    room.round += 1;
    assignRoles(room);
    room.phase = 'mastermind';
    room.mastermindData = { fusions: [], selectedFusion: null, crimeDescription: '' };
    room.drawing = { strokes: [], snapshot: null, locked: false };
    room.guess = { guesses: [], pointsAwarded: 0 };
    room.reveal = { correct: null };
    broadcastRoom(room);
  });

  socket.on('submitFusionPair', ({ code, fusions }) => {
    const room = rooms.get(code);
    if (!room) {
      return;
    }
    const player = getPlayerBySocket(room, socket.id);
    if (!player || room.roleMap[player.id] !== 'mastermind') {
      socket.emit('errorMessage', 'Only the Mastermind can submit fusions.');
      return;
    }
    room.mastermindData.fusions = fusions.map((fusion) => normalizeFusionEntry(fusion));
    room.mastermindData.selectedFusion = null;
    room.mastermindData.crimeDescription = '';
    const pairLabel = fusions.map((fusion) => fusion.label).join(' | ');
    console.info(`[room ${code}] fusion pair submitted: ${pairLabel}`);
    broadcastRoom(room);
  });

  socket.on('selectFusion', ({ code, fusionIndex, crimeDescription }) => {
    const room = rooms.get(code);
    if (!room) {
      return;
    }
    const player = getPlayerBySocket(room, socket.id);
    if (!player || room.roleMap[player.id] !== 'mastermind') {
      socket.emit('errorMessage', 'Only the Mastermind can select a fusion.');
      return;
    }
    const selectedFusion = normalizeFusionEntry(room.mastermindData.fusions[fusionIndex]);
    room.mastermindData.selectedFusion = selectedFusion;
    room.mastermindData.crimeDescription = crimeDescription;
    console.info(`[room ${code}] fusion selected: ${selectedFusion?.label || 'unknown'}`);
    broadcastRoom(room);
  });

  socket.on('revealToWitness', ({ code }) => {
    const room = rooms.get(code);
    if (!room) {
      return;
    }
    room.phase = 'witness';
    room.drawing.locked = false;
    broadcastRoom(room);
    io.to(code).emit('witnessTimer', { duration: 20, startsAt: Date.now() });

    if (room.timers.witness) {
      clearTimeout(room.timers.witness);
    }

    room.timers.witness = setTimeout(() => {
      room.phase = 'drawing';
      broadcastRoom(room);
    }, 20000);
  });

  socket.on('stroke', ({ code, stroke }) => {
    const room = rooms.get(code);
    if (!room || room.phase !== 'drawing') {
      return;
    }
    const player = getPlayerBySocket(room, socket.id);
    if (!player || room.roleMap[player.id] !== 'artist') {
      return;
    }
    room.drawing.strokes.push(stroke);
    io.to(code).emit('drawingUpdate', room.drawing.strokes);
  });

  socket.on('undoStroke', ({ code }) => {
    const room = rooms.get(code);
    if (!room || room.phase !== 'drawing') {
      return;
    }
    const player = getPlayerBySocket(room, socket.id);
    if (!player || room.roleMap[player.id] !== 'artist') {
      return;
    }
    room.drawing.strokes.pop();
    io.to(code).emit('drawingUpdate', room.drawing.strokes);
  });

  socket.on('clearDrawing', ({ code }) => {
    const room = rooms.get(code);
    if (!room || room.phase !== 'drawing') {
      return;
    }
    const player = getPlayerBySocket(room, socket.id);
    if (!player || room.roleMap[player.id] !== 'artist') {
      return;
    }
    room.drawing.strokes = [];
    io.to(code).emit('drawingUpdate', room.drawing.strokes);
  });

  socket.on('submitSnapshot', ({ code, snapshot }) => {
    const room = rooms.get(code);
    if (!room) {
      return;
    }
    room.drawing.snapshot = snapshot;
  });

  socket.on('drawingDone', ({ code }) => {
    const room = rooms.get(code);
    if (!room) {
      return;
    }
    const player = getPlayerBySocket(room, socket.id);
    if (!player || room.roleMap[player.id] !== 'witness') {
      socket.emit('errorMessage', 'Only the Witness can end the drawing stage.');
      return;
    }
    room.phase = 'guessing';
    room.drawing.locked = true;
    broadcastRoom(room);
  });

  socket.on('submitGuess', ({ code, guessA, guessB }) => {
    const room = rooms.get(code);
    if (!room) {
      return;
    }
    const player = getPlayerBySocket(room, socket.id);
    if (!player || room.roleMap[player.id] !== 'guesser') {
      socket.emit('errorMessage', 'Only the Guesser can submit guesses.');
      return;
    }
    const selectedFusion = room.mastermindData.selectedFusion;
    const correctA = selectedFusion?.head || selectedFusion?.label?.split('/')[0]?.trim() || '';
    const correctB = selectedFusion?.body || selectedFusion?.label?.split('/')[1]?.trim() || '';
    const points = calculateScore(correctA, correctB, guessA, guessB);
    room.guess = { guesses: [guessA, guessB], pointsAwarded: points };
    room.reveal = {
      correct: room.mastermindData.selectedFusion
    };
    room.players = room.players.map((roomPlayer) =>
      roomPlayer.id === player.id ? { ...roomPlayer, score: roomPlayer.score + points } : roomPlayer
    );
    room.phase = 'reveal';
    const missedMessages = room.chatMessages.filter((message) => message.id > player.lastChatSeen);
    if (missedMessages.length && player.socketId) {
      io.to(player.socketId).emit('chatCatchUp', missedMessages);
      player.lastChatSeen = room.chatMessages[room.chatMessages.length - 1].id;
    }
    broadcastRoom(room);
  });

  socket.on('nextRound', ({ code }) => {
    const room = rooms.get(code);
    if (!room) {
      return;
    }
    const player = getPlayerBySocket(room, socket.id);
    if (!player || room.hostId !== player.id) {
      socket.emit('errorMessage', 'Only the host can start the next round.');
      return;
    }
    room.phase = 'mastermind';
    room.round += 1;
    assignRoles(room);
    room.mastermindData = { fusions: [], selectedFusion: null, crimeDescription: '' };
    room.drawing = { strokes: [], snapshot: null, locked: false };
    room.guess = { guesses: [], pointsAwarded: 0 };
    room.reveal = { correct: null };
    broadcastRoom(room);
  });

  socket.on('voteKick', ({ code, targetId }) => {
    const room = rooms.get(code);
    if (!room) {
      return;
    }
    const voter = getPlayerBySocket(room, socket.id);
    if (!voter) {
      return;
    }
    if (voter.id === targetId) {
      socket.emit('errorMessage', 'You cannot vote to kick yourself.');
      return;
    }
    const target = room.players.find((player) => player.id === targetId);
    if (!target) {
      socket.emit('errorMessage', 'Player not found.');
      return;
    }
    if (room.kickedIds.has(targetId)) {
      return;
    }
    const voters = room.kickVotes.get(targetId) || new Set();
    voters.add(voter.id);
    room.kickVotes.set(targetId, voters);

    // Majority vote with a minimum of 2 votes required.
    const threshold = Math.max(2, Math.ceil(room.players.length / 2));
    if (voters.size >= threshold) {
      room.kickVotes.delete(targetId);
      removeVotesForPlayer(room, targetId);
      room.kickedIds.add(targetId);
      room.kickedNames.add(normalizeNameValue(target.name));
      room.players = room.players.filter((player) => player.id !== targetId);
      if (target.socketId) {
        io.to(target.socketId).emit('kicked', 'You were kicked from this lobby.');
        io.sockets.sockets.get(target.socketId)?.disconnect(true);
      }
      if (room.hostId === targetId && room.players.length > 0) {
        room.hostId = room.players[0].id;
      }
      if (room.round > 0) {
        assignRoles(room);
      }
      if (room.players.length < 4) {
        room.phase = 'lobby';
      }
    }
    broadcastRoom(room);
  });

  socket.on('sendChat', ({ code, message }) => {
    const room = rooms.get(code);
    if (!room) {
      return;
    }
    const trimmed = message?.trim();
    if (!trimmed) {
      return;
    }
    const player = getPlayerBySocket(room, socket.id);
    const spectator = player ? null : getSpectatorBySocket(room, socket.id);
    if (!player && !spectator) {
      return;
    }
    const senderName = player?.name || spectator?.name || 'Unknown';
    room.chatMessageId += 1;
    const chatMessage = {
      id: room.chatMessageId,
      name: senderName,
      text: trimmed,
      at: Date.now()
    };
    room.chatMessages.push(chatMessage);
    deliverChatMessage(room, chatMessage);
  });

  socket.on('disconnect', () => {
    rooms.forEach((room) => {
      const player = room.players.find((candidate) => candidate.socketId === socket.id);
      if (player) {
        player.connected = false;
        player.socketId = null;
        removeVotesForPlayer(room, player.id);
        if (room.players.every((candidate) => !candidate.connected) && room.spectators.length === 0) {
          rooms.delete(room.code);
          return;
        }
        if (room.players.length < 4) {
          room.phase = 'lobby';
        }
        broadcastRoom(room);
        return;
      }
      const spectator = room.spectators.find((candidate) => candidate.socketId === socket.id);
      if (!spectator) {
        return;
      }
      spectator.connected = false;
      spectator.socketId = null;
      if (room.players.every((candidate) => !candidate.connected) && room.spectators.every((candidate) => !candidate.connected)) {
        rooms.delete(room.code);
        return;
      }
      broadcastRoom(room);
    });
  });
});

app.get('/health', (req, res) => {
  res.json({ status: 'ok' });
});

app.get('/api/random-fusion-pair', async (req, res) => {
  try {
    const fusionPair = await fetchRandomFusionPair();
    res.json(fusionPair);
  } catch (error) {
    res.status(500).json({ error: 'Unable to generate fusion sprites. Please try again.' });
  }
});

app.get('/api/pokedex', (req, res) => {
  const entries = Object.entries(pokedex).map(([id, name]) => ({
    id: Number(id),
    name
  }));
  res.json(entries);
});

server.listen(PORT, () => {
  console.log(`Server listening on port ${PORT}`);
});
