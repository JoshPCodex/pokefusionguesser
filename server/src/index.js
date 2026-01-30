import express from 'express';
import http from 'http';
import { Server } from 'socket.io';
import { chromium } from 'playwright';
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
  players: room.players,
  phase: room.phase,
  round: room.round,
  roleMap: room.roleMap,
  mastermindData: room.mastermindData,
  drawing: room.drawing,
  guess: room.guess,
  reveal: room.reveal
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
  io.to(room.code).emit('roomUpdate', getRoomState(room));
};

const cacheFusion = (fusion) => {
  recentFusionCache.unshift(fusion.imageUrl);
  if (recentFusionCache.length > CACHE_LIMIT) {
    recentFusionCache.pop();
  }
};

const fetchRandomFusion = async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage();
  await page.goto('https://infinite-fusion.net', { waitUntil: 'networkidle' });
  await page.click('text=Random');
  await page.waitForTimeout(1500);

  const fusion = await page.evaluate(() => {
    const image = document.querySelector('img')?.src || '';
    const titleText = document.querySelector('h1, h2')?.textContent || '';
    const altText = document.querySelector('img')?.alt || '';
    return {
      imageUrl: image,
      label: titleText.trim() || altText.trim(),
      head: '',
      body: ''
    };
  });

  await browser.close();

  if (!fusion.imageUrl) {
    throw new Error('Failed to fetch fusion image');
  }

  if (recentFusionCache.includes(fusion.imageUrl)) {
    return fetchRandomFusion();
  }

  cacheFusion(fusion);
  return fusion;
};

const fetchTwoFusions = async () => {
  const fusionA = await fetchRandomFusion();
  let fusionB = await fetchRandomFusion();
  let attempts = 0;
  while (fusionA.imageUrl === fusionB.imageUrl && attempts < 5) {
    fusionB = await fetchRandomFusion();
    attempts += 1;
  }
  return [fusionA, fusionB];
};

io.on('connection', (socket) => {
  socket.on('createRoom', ({ name }) => {
    const code = createRoomCode();
    const room = {
      code,
      hostId: socket.id,
      players: [{ id: socket.id, name, score: 0 }],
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
      timers: {}
    };
    rooms.set(code, room);
    socket.join(code);
    broadcastRoom(room);
  });

  socket.on('joinRoom', ({ code, name }) => {
    const room = rooms.get(code);
    if (!room) {
      socket.emit('errorMessage', 'Room not found.');
      return;
    }
    if (room.players.length >= 4) {
      socket.emit('errorMessage', 'Room already has 4 players.');
      return;
    }
    room.players.push({ id: socket.id, name, score: 0 });
    socket.join(code);
    broadcastRoom(room);
  });

  socket.on('startRound', () => {
    const room = Array.from(rooms.values()).find((value) => value.hostId === socket.id);
    if (!room) {
      socket.emit('errorMessage', 'Only the host can start rounds.');
      return;
    }
    if (room.players.length < 4) {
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

  socket.on('fetchFusions', async ({ code }) => {
    const room = rooms.get(code);
    if (!room) {
      return;
    }
    if (room.roleMap[socket.id] !== 'mastermind') {
      socket.emit('errorMessage', 'Only the Mastermind can fetch fusions.');
      return;
    }
    try {
      const fusions = await fetchTwoFusions();
      room.mastermindData.fusions = fusions;
      socket.emit('fusionsReady', fusions);
      broadcastRoom(room);
    } catch (error) {
      socket.emit('fusionFetchFailed', 'Playwright failed to fetch random fusions. Use manual fallback.');
    }
  });

  socket.on('submitManualFusions', ({ code, fusions }) => {
    const room = rooms.get(code);
    if (!room) {
      return;
    }
    if (room.roleMap[socket.id] !== 'mastermind') {
      socket.emit('errorMessage', 'Only the Mastermind can submit fusions.');
      return;
    }
    room.mastermindData.fusions = fusions;
    socket.emit('fusionsReady', fusions);
    broadcastRoom(room);
  });

  socket.on('selectFusion', ({ code, fusionIndex, crimeDescription }) => {
    const room = rooms.get(code);
    if (!room) {
      return;
    }
    if (room.roleMap[socket.id] !== 'mastermind') {
      socket.emit('errorMessage', 'Only the Mastermind can select a fusion.');
      return;
    }
    const selectedFusion = room.mastermindData.fusions[fusionIndex];
    room.mastermindData.selectedFusion = selectedFusion;
    room.mastermindData.crimeDescription = crimeDescription;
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
    if (room.roleMap[socket.id] !== 'artist') {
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
    if (room.roleMap[socket.id] !== 'artist') {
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
    if (room.roleMap[socket.id] !== 'artist') {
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
    if (room.roleMap[socket.id] !== 'witness') {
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
    if (room.roleMap[socket.id] !== 'guesser') {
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
    room.players = room.players.map((player) =>
      player.id === socket.id ? { ...player, score: player.score + points } : player
    );
    room.phase = 'reveal';
    broadcastRoom(room);
  });

  socket.on('nextRound', ({ code }) => {
    const room = rooms.get(code);
    if (!room) {
      return;
    }
    if (room.hostId !== socket.id) {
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

  socket.on('disconnect', () => {
    rooms.forEach((room) => {
      const playerIndex = room.players.findIndex((player) => player.id === socket.id);
      if (playerIndex === -1) {
        return;
      }
      room.players.splice(playerIndex, 1);
      if (room.players.length === 0) {
        rooms.delete(room.code);
        return;
      }
      if (room.hostId === socket.id) {
        room.hostId = room.players[0].id;
      }
      assignRoles(room);
      broadcastRoom(room);
    });
  });
});

app.get('/health', (req, res) => {
  res.json({ status: 'ok' });
});

server.listen(PORT, () => {
  console.log(`Server listening on port ${PORT}`);
});
