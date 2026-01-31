import React, { useEffect, useMemo, useRef, useState } from 'react';
import { io } from 'socket.io-client';


const RoleBadge = ({ role }) => {
  const labels = {
    mastermind: 'Criminal Mastermind',
    witness: 'Eye Witness',
    artist: 'Sketch Artist',
    guesser: 'Guesser',
    spectator: 'Spectator'
  };

  return <span className={`role role-${role}`}>{labels[role] || 'Waiting'}</span>;
};

const DrawingBoard = ({
  canDraw,
  strokes,
  onStroke,
  onUndo,
  onClear,
  locked,
  onSnapshot
}) => {
  const canvasRef = useRef(null);
  const resizeObserverRef = useRef(null);
  const [drawing, setDrawing] = useState(false);
  const [tool, setTool] = useState('pen');
  const [color, setColor] = useState('#ff4d4d');
  const [size, setSize] = useState(6);
  const [currentStroke, setCurrentStroke] = useState(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) {
      return;
    }
    const updateCanvasSize = () => {
      const rect = canvas.getBoundingClientRect();
      const ratio = window.devicePixelRatio || 1;
      canvas.width = Math.round(rect.width * ratio);
      canvas.height = Math.round(rect.height * ratio);
    };
    updateCanvasSize();
    resizeObserverRef.current = new ResizeObserver(updateCanvasSize);
    resizeObserverRef.current.observe(canvas);
    return () => {
      resizeObserverRef.current?.disconnect();
    };
  }, []);

  useEffect(() => {
    const canvas = canvasRef.current;
    const context = canvas.getContext('2d');
    context.clearRect(0, 0, canvas.width, canvas.height);
    strokes.forEach((stroke) => drawStroke(context, stroke));
  }, [strokes]);

  const drawStroke = (context, stroke) => {
    context.lineJoin = 'round';
    context.lineCap = 'round';
    context.strokeStyle = stroke.tool === 'eraser' ? '#ffffff' : stroke.color;
    context.lineWidth = stroke.size;
    context.beginPath();
    stroke.points.forEach((point, index) => {
      if (index === 0) {
        context.moveTo(point.x, point.y);
      } else {
        context.lineTo(point.x, point.y);
      }
    });
    context.stroke();
  };

  const getPoint = (event) => {
    const rect = canvasRef.current.getBoundingClientRect();
    const scaleX = canvasRef.current.width / rect.width;
    const scaleY = canvasRef.current.height / rect.height;
    return {
      x: (event.clientX - rect.left) * scaleX,
      y: (event.clientY - rect.top) * scaleY
    };
  };

  const startDrawing = (event) => {
    if (!canDraw || locked) {
      return;
    }
    event.preventDefault();
    const point = getPoint(event);
    const stroke = {
      tool,
      color,
      size,
      points: [point]
    };
    event.currentTarget.setPointerCapture?.(event.pointerId);
    setCurrentStroke(stroke);
    setDrawing(true);
  };

  const draw = (event) => {
    if (!drawing || !currentStroke) {
      return;
    }
    event.preventDefault();
    const point = getPoint(event);
    setCurrentStroke((prev) => ({
      ...prev,
      points: [...prev.points, point]
    }));
  };

  const endDrawing = (event) => {
    if (!drawing || !currentStroke) {
      return;
    }
    event?.preventDefault();
    onStroke(currentStroke);
    setDrawing(false);
    setCurrentStroke(null);
  };

  useEffect(() => {
    if (!currentStroke) {
      return;
    }
    const canvas = canvasRef.current;
    const context = canvas.getContext('2d');
    drawStroke(context, currentStroke);
  }, [currentStroke]);

  useEffect(() => {
    if (!onSnapshot || !canvasRef.current) {
      return;
    }
    const dataUrl = canvasRef.current.toDataURL('image/png');
    onSnapshot(dataUrl);
  }, [strokes, onSnapshot]);

  return (
    <div className="canvas-wrapper">
      <div className="toolbar">
        <label>
          Tool
          <select value={tool} onChange={(event) => setTool(event.target.value)}>
            <option value="pen">Pen</option>
            <option value="eraser">Eraser</option>
          </select>
        </label>
        <label>
          Color
          <input type="color" value={color} onChange={(event) => setColor(event.target.value)} />
        </label>
        <label>
          Brush Size
          <input
            type="range"
            min="2"
            max="20"
            value={size}
            onChange={(event) => setSize(Number(event.target.value))}
          />
        </label>
        <button type="button" onClick={onUndo} disabled={!canDraw || locked || strokes.length === 0}>
          Undo
        </button>
        <button type="button" onClick={onClear} disabled={!canDraw || locked}>
          Clear
        </button>
      </div>
      <canvas
        ref={canvasRef}
        onPointerDown={startDrawing}
        onPointerMove={draw}
        onPointerUp={endDrawing}
        onPointerCancel={endDrawing}
        onPointerLeave={endDrawing}
      />
    </div>
  );
};

const App = () => {
  const [socket] = useState(() => io({ path: '/socket.io' }));
  // Persist a stable playerId so reconnects restore roles after refreshes.
  const [playerId, setPlayerId] = useState(() => localStorage.getItem('playerId') || '');
  const [spectatorId, setSpectatorId] = useState(() => localStorage.getItem('spectatorId') || '');
  const [name, setName] = useState('');
  const [roomCode, setRoomCode] = useState('');
  const [room, setRoom] = useState(null);
  const [error, setError] = useState('');
  const [kickedNotice, setKickedNotice] = useState('');
  const [canSpectate, setCanSpectate] = useState(false);
  const [chatMessages, setChatMessages] = useState([]);
  const [chatInput, setChatInput] = useState('');
  const [chatNotice, setChatNotice] = useState('');
  const [fusions, setFusions] = useState([]);
  const [fusionError, setFusionError] = useState('');
  const [fusionLoading, setFusionLoading] = useState(false);
  const fusionRequestRef = useRef(0);
  const [crimeDescription, setCrimeDescription] = useState('');
  const [countdown, setCountdown] = useState(0);
  const [strokes, setStrokes] = useState([]);
  const [guessA, setGuessA] = useState('');
  const [guessB, setGuessB] = useState('');
  const [pokedex, setPokedex] = useState([]);
  const [guessSuggestionsA, setGuessSuggestionsA] = useState([]);
  const [guessSuggestionsB, setGuessSuggestionsB] = useState([]);
  const suggestionsTimer = useRef(null);

  const myRole = useMemo(() => room?.roleMap?.[playerId], [room, playerId]);
  const isHost = room?.hostId === playerId;
  const isSpectator = Boolean(spectatorId) && !playerId;
  const chatPausedForMe = room?.chatPausedForGuesser && myRole === 'guesser';
  const displayRole = isSpectator ? 'spectator' : myRole;
  const revealFusion = room?.reveal?.correct;
  const pokedexMap = useMemo(
    () => pokedex.reduce((acc, entry) => ({ ...acc, [entry.id]: entry.name }), {}),
    [pokedex]
  );

  const getFusionLabel = (fusion) => {
    if (!fusion) {
      return 'Unknown fusion';
    }
    if (fusion.headId && fusion.bodyId) {
      const headName = pokedexMap[fusion.headId] || `#${fusion.headId}`;
      const bodyName = pokedexMap[fusion.bodyId] || `#${fusion.bodyId}`;
      return `${headName} + ${bodyName}`;
    }
    return fusion.label || 'Unknown fusion';
  };

  useEffect(() => {
    const pathCode = window.location.pathname.replace('/', '').trim();
    if (/^[A-Za-z0-9]{4,8}$/.test(pathCode)) {
      setRoomCode(pathCode.toUpperCase());
    }
  }, []);

  useEffect(() => {
    socket.on('roomUpdate', (data) => {
      setRoom(data);
      if (data?.drawing?.strokes) {
        setStrokes(data.drawing.strokes);
      }
      if (data?.chatPausedForGuesser && myRole === 'guesser') {
        setChatNotice('Chat is paused for you until you submit your guess.');
      } else {
        setChatNotice('');
      }
    });
    socket.on('errorMessage', (message) => {
      setError(message);
      if (message === 'Room already has 4 players.') {
        setCanSpectate(true);
      } else {
        setCanSpectate(false);
      }
    });
    socket.on('playerIdentity', ({ playerId: newPlayerId }) => {
      if (!newPlayerId) {
        return;
      }
      localStorage.setItem('playerId', newPlayerId);
      setPlayerId(newPlayerId);
      setSpectatorId('');
      localStorage.removeItem('spectatorId');
    });
    socket.on('spectatorIdentity', ({ spectatorId: newSpectatorId }) => {
      if (!newSpectatorId) {
        return;
      }
      localStorage.setItem('spectatorId', newSpectatorId);
      setSpectatorId(newSpectatorId);
      setPlayerId('');
      localStorage.removeItem('playerId');
    });
    socket.on('kicked', (message) => {
      localStorage.removeItem('playerId');
      localStorage.removeItem('spectatorId');
      localStorage.setItem('kickedName', name.trim());
      setPlayerId('');
      setSpectatorId('');
      setRoom(null);
      setKickedNotice(message);
    });
    socket.on('chatHistory', (messages) => {
      setChatMessages(messages);
    });
    socket.on('chatMessage', (message) => {
      setChatMessages((prev) => [...prev, message]);
    });
    socket.on('chatCatchUp', (messages) => {
      setChatMessages((prev) => [...prev, ...messages]);
      setChatNotice('');
    });
    socket.on('drawingUpdate', (data) => setStrokes(data));
    socket.on('witnessTimer', ({ duration, startsAt }) => {
      const end = startsAt + duration * 1000;
      const interval = setInterval(() => {
        const remaining = Math.max(0, Math.ceil((end - Date.now()) / 1000));
        setCountdown(remaining);
        if (remaining <= 0) {
          clearInterval(interval);
        }
      }, 500);
    });

    return () => {
      socket.off('roomUpdate');
      socket.off('errorMessage');
      socket.off('drawingUpdate');
      socket.off('witnessTimer');
      socket.off('playerIdentity');
      socket.off('spectatorIdentity');
      socket.off('kicked');
      socket.off('chatHistory');
      socket.off('chatMessage');
      socket.off('chatCatchUp');
    };
  }, [socket, name, myRole]);

  useEffect(() => {
    let isMounted = true;
    const loadPokedex = async () => {
      try {
        const response = await fetch('/api/pokedex');
        if (!response.ok) {
          return;
        }
        const data = await response.json();
        if (isMounted) {
          setPokedex(data);
        }
      } catch (error) {
        // Ignore pokedex load errors; autocomplete will stay empty.
      }
    };
    loadPokedex();
    return () => {
      isMounted = false;
    };
  }, []);

  const createRoom = () => {
    if (!name.trim()) {
      setError('Please enter a name.');
      return;
    }
    if (localStorage.getItem('kickedName') === name.trim()) {
      setError('Please choose a different name to rejoin this lobby.');
      return;
    }
    socket.emit('createRoom', { name });
    setError('');
    setKickedNotice('');
    setCanSpectate(false);
  };

  const joinRoom = () => {
    if (!name.trim() || !roomCode.trim()) {
      setError('Enter a name and room code.');
      return;
    }
    if (localStorage.getItem('kickedName') === name.trim()) {
      setError('Please choose a different name to rejoin this lobby.');
      return;
    }
    socket.emit('joinRoom', {
      name,
      code: roomCode.trim().toUpperCase(),
      playerId
    });
    setError('');
    setKickedNotice('');
    setCanSpectate(false);
  };

  const joinSpectator = () => {
    if (!name.trim() || !roomCode.trim()) {
      setError('Enter a name and room code.');
      return;
    }
    socket.emit('joinSpectator', {
      name,
      code: roomCode.trim().toUpperCase(),
      spectatorId
    });
    setError('');
    setKickedNotice('');
    setCanSpectate(false);
  };

  const startRound = () => socket.emit('startRound');

  const fetchFusions = async () => {
    if (!room?.code) {
      return;
    }
    if (fusionLoading) {
      return;
    }
    const requestId = fusionRequestRef.current + 1;
    fusionRequestRef.current = requestId;
    setFusionLoading(true);
    try {
      const response = await fetch('/api/random-fusion-pair');
      if (!response.ok) {
        throw new Error('Unable to fetch fusion sprites.');
      }
      const data = await response.json();
      if (requestId !== fusionRequestRef.current) {
        return;
      }
      const generated = [
        {
          imageUrl: data.urlXY,
          label: `${data.nameX} + ${data.nameY}`,
          head: data.nameX,
          body: data.nameY,
          headId: data.x,
          bodyId: data.y
        },
        {
          imageUrl: data.urlYX,
          label: `${data.nameY} + ${data.nameX}`,
          head: data.nameY,
          body: data.nameX,
          headId: data.y,
          bodyId: data.x
        }
      ];
      setFusions(generated);
      console.info('Fusion pair loaded', { requestId, x: data.x, y: data.y });
      socket.emit('submitFusionPair', { code: room.code, fusions: generated });
      setFusionError('');
    } catch (error) {
      setFusionError('Sprite not available yet. Please try again.');
    } finally {
      setFusionLoading(false);
    }
  };

  const selectFusion = (index) => {
    if (!room?.code) {
      return;
    }
    socket.emit('selectFusion', { code: room.code, fusionIndex: index, crimeDescription });
  };

  const revealToWitness = () => {
    if (!room?.code) {
      return;
    }
    socket.emit('revealToWitness', { code: room.code });
  };

  const sendStroke = (stroke) => {
    if (!room?.code) {
      return;
    }
    socket.emit('stroke', { code: room.code, stroke });
  };

  const undoStroke = () => {
    if (!room?.code) {
      return;
    }
    socket.emit('undoStroke', { code: room.code });
  };

  const clearDrawing = () => {
    if (!room?.code) {
      return;
    }
    socket.emit('clearDrawing', { code: room.code });
  };

  const submitSnapshot = (dataUrl) => {
    if (!room?.code) {
      return;
    }
    socket.emit('submitSnapshot', { code: room.code, snapshot: dataUrl });
  };

  const finishDrawing = () => {
    if (!room?.code) {
      return;
    }
    socket.emit('drawingDone', { code: room.code });
  };

  const submitGuess = () => {
    if (!room?.code) {
      return;
    }
    socket.emit('submitGuess', { code: room.code, guessA, guessB });
  };

  const updateSuggestions = (value, setSuggestions) => {
    const trimmed = value.trim().toLowerCase();
    if (!trimmed) {
      setSuggestions([]);
      return;
    }
    const matches = pokedex
      .filter((entry) => entry.name.toLowerCase().includes(trimmed))
      .slice(0, 8);
    setSuggestions(matches);
  };

  useEffect(() => {
    if (suggestionsTimer.current) {
      clearTimeout(suggestionsTimer.current);
    }
    suggestionsTimer.current = setTimeout(() => {
      updateSuggestions(guessA, setGuessSuggestionsA);
      updateSuggestions(guessB, setGuessSuggestionsB);
    }, 150);
    return () => {
      if (suggestionsTimer.current) {
        clearTimeout(suggestionsTimer.current);
      }
    };
  }, [guessA, guessB, pokedex]);

  const sendChat = () => {
    if (!room?.code || !chatInput.trim() || chatPausedForMe) {
      return;
    }
    socket.emit('sendChat', { code: room.code, message: chatInput });
    setChatInput('');
  };

  const voteKick = (targetId) => {
    if (!room?.code) {
      return;
    }
    socket.emit('voteKick', { code: room.code, targetId });
  };

  const nextRound = () => {
    if (!room?.code) {
      return;
    }
    socket.emit('nextRound', { code: room.code });
  };

  if (!room) {
    return (
      <div className="page">
        <header>
          <h1>PokeFusion Guesser</h1>
          <p>Start by choosing a name and creating or joining a room.</p>
        </header>
        <div className="card">
          <label>
            Your name
            <input
              value={name}
              onChange={(event) => setName(event.target.value)}
              autoComplete="off"
              autoCorrect="off"
              autoCapitalize="none"
              spellCheck={false}
              name="lobby_name"
            />
          </label>
          <div className="button-row">
            <button type="button" onClick={createRoom}>
              Create Lobby
            </button>
            <button type="button" onClick={joinRoom}>
              Join Lobby
            </button>
            {canSpectate && (
              <button type="button" className="ghost" onClick={joinSpectator}>
                Join as Spectator
              </button>
            )}
          </div>
          <label>
            Room code
            <input value={roomCode} onChange={(event) => setRoomCode(event.target.value)} />
          </label>
          {kickedNotice && <p className="error">{kickedNotice}</p>}
          {error && <p className="error">{error}</p>}
        </div>
      </div>
    );
  }

  return (
    <div className="page">
      <header className="room-header">
        <div>
          <h1>PokeFusion Guesser</h1>
          <p>
            Room <strong>{room.code}</strong> · Round {room.round}
          </p>
        </div>
        <div>
          <p>Role: <RoleBadge role={displayRole} /></p>
        </div>
      </header>

      <section className="card">
        <h2>Players</h2>
        <ul className="player-list">
          {room.players.map((player) => (
            <li key={player.id}>
              <span>
                {player.name}
                {!player.connected && <span className="disconnected"> (disconnected)</span>}
              </span>
              <span className="score">{player.score} pts</span>
              <span className="role-label">{room.roleMap?.[player.id] || 'waiting'}</span>
              {player.id === room.hostId && <span className="host">Host</span>}
              {player.id !== playerId && (
                <button
                  type="button"
                  className="ghost"
                  onClick={() => voteKick(player.id)}
                >
                  Vote Kick
                  {room.voteCounts?.[player.id]
                    ? ` (${room.voteCounts[player.id]})`
                    : ''}
                </button>
              )}
            </li>
          ))}
        </ul>
        {room.spectators?.length > 0 && (
          <>
            <h3>Spectators</h3>
            <ul className="player-list">
              {room.spectators.map((spectator) => (
                <li key={spectator.id}>
                  <span>
                    {spectator.name}
                    {!spectator.connected && (
                      <span className="disconnected"> (disconnected)</span>
                    )}
                  </span>
                  <span className="role-label">spectator</span>
                </li>
              ))}
            </ul>
          </>
        )}
        {room.phase === 'lobby' && (
          <div className="button-row">
            <p>Waiting for 4 players to join.</p>
            {isHost && (
              <button type="button" onClick={startRound}>
                Start Round
              </button>
            )}
          </div>
        )}
      </section>

      <section className="card">
        <h2>Lobby Chat</h2>
        {chatNotice && <p className="notice">{chatNotice}</p>}
        {chatPausedForMe && (
          <p className="notice">
            Chat will resume after you submit your guess. You can still read previous messages.
          </p>
        )}
        <div className="chat-log">
          {chatMessages.map((message) => (
            <div key={message.id} className="chat-message">
              <span className="chat-name">{message.name}:</span>
              <span>{message.text}</span>
            </div>
          ))}
        </div>
        <div className="chat-input">
          <input
            value={chatInput}
            placeholder={chatPausedForMe ? 'Chat paused while you guess.' : 'Type a message...'}
            onChange={(event) => setChatInput(event.target.value)}
            disabled={chatPausedForMe}
          />
          <button type="button" onClick={sendChat} disabled={chatPausedForMe}>
            Send
          </button>
        </div>
      </section>

      {room.phase === 'mastermind' && myRole === 'mastermind' && (
        <section className="card">
          <h2>Mastermind Setup</h2>
          <p>Fetch two random fusion options.</p>
          <div className="button-row">
            <button type="button" onClick={fetchFusions} disabled={fusionLoading}>
              {fusionLoading ? 'Loading Fusions...' : 'Fetch Random Fusions'}
            </button>
          </div>
          {fusionError && <p className="error">{fusionError}</p>}
          {fusions.length > 0 && (
            <div className="fusion-grid">
              {fusions.map((fusion, index) => (
                <button
                  key={`${fusion.imageUrl}-${index}`}
                  type="button"
                  className="fusion-card"
                  onClick={() => selectFusion(index)}
                >
                  <img src={fusion.imageUrl} alt={fusion.label || 'Fusion'} />
                  <p className="fusion-label">{getFusionLabel(fusion)}</p>
                  <a
                    href={`https://infinite-fusion.net/?headId=${fusion.headId}&bodyId=${fusion.bodyId}`}
                    target="_blank"
                    rel="noreferrer"
                    className="fusion-link"
                  >
                    View fusion stats ↗
                  </a>
                </button>
              ))}
            </div>
          )}

          <label className="full">
            Crime description
            <textarea
              value={crimeDescription}
              onChange={(event) => setCrimeDescription(event.target.value)}
            />
          </label>
          {room.mastermindData?.selectedFusion && (
            <div className="button-row">
              <button type="button" onClick={revealToWitness}>
                Reveal to Witness
              </button>
            </div>
          )}
        </section>
      )}

      {room.phase === 'mastermind' && myRole !== 'mastermind' && (
        <section className="card">
          <h2>Mastermind is preparing the crime...</h2>
          <p>Hang tight while the Mastermind chooses the fusion.</p>
        </section>
      )}

      {room.phase === 'witness' && (
        <section className="card">
          <h2>Witness Viewing</h2>
          {myRole === 'witness' ? (
            <div className="witness-view">
              <p className="countdown">Time left: {countdown}s</p>
              {room.mastermindData?.selectedFusion && (
                <img
                  src={room.mastermindData.selectedFusion.imageUrl}
                  alt="Chosen fusion"
                />
              )}
              <p className="crime">{room.mastermindData?.crimeDescription}</p>
            </div>
          ) : (
            <p>Only the Eye Witness can see the fusion right now.</p>
          )}
        </section>
      )}

      {room.phase === 'drawing' && (
        <section className="card">
          <h2>Drawing Stage</h2>
          {myRole === 'guesser' ? (
            <div className="waiting">
              <p>The sketch artist is drawing. You'll see it when guessing begins.</p>
            </div>
          ) : (
            <>
              <DrawingBoard
                canDraw={myRole === 'artist'}
                strokes={strokes}
                onStroke={sendStroke}
                onUndo={undoStroke}
                onClear={clearDrawing}
                locked={room.drawing?.locked}
                onSnapshot={submitSnapshot}
              />
              {myRole === 'witness' && (
                <div className="button-row">
                  <button type="button" onClick={finishDrawing}>
                    Done
                  </button>
                </div>
              )}
            </>
          )}
        </section>
      )}

      {room.phase === 'guessing' && (
        <section className="card">
          <h2>Guessing Stage</h2>
          {myRole === 'guesser' ? (
            <>
              {room.drawing?.snapshot ? (
                <div className="sketch-snapshot">
                  <img src={room.drawing.snapshot} alt="Sketch" />
                </div>
              ) : (
                <p>Loading sketch...</p>
              )}
              <div className="guess-form">
                <label>
                  Guess Pokémon A
                  <input
                    value={guessA}
                    onChange={(event) => setGuessA(event.target.value)}
                    placeholder="Start typing a Pokémon name"
                    name="pokemon-a"
                    autoComplete="off"
                    autoCorrect="off"
                    autoCapitalize="none"
                    spellCheck={false}
                    inputMode="text"
                  />
                </label>
                {guessSuggestionsA.length > 0 && (
                  <div className="suggestions">
                    {guessSuggestionsA.map((entry) => (
                      <button
                        key={`guessA-${entry.id}`}
                        type="button"
                        onClick={() => setGuessA(entry.name)}
                      >
                        {entry.name}
                      </button>
                    ))}
                  </div>
                )}
                <label>
                  Guess Pokémon B
                  <input
                    value={guessB}
                    onChange={(event) => setGuessB(event.target.value)}
                    placeholder="Start typing a Pokémon name"
                    name="pokemon-b"
                    autoComplete="off"
                    autoCorrect="off"
                    autoCapitalize="none"
                    spellCheck={false}
                    inputMode="text"
                  />
                </label>
                {guessSuggestionsB.length > 0 && (
                  <div className="suggestions">
                    {guessSuggestionsB.map((entry) => (
                      <button
                        key={`guessB-${entry.id}`}
                        type="button"
                        onClick={() => setGuessB(entry.name)}
                      >
                        {entry.name}
                      </button>
                    ))}
                  </div>
                )}
                <button type="button" onClick={submitGuess}>
                  Lock In Guess
                </button>
              </div>
            </>
          ) : (
            <p>Waiting for the Guesser to lock in their choice.</p>
          )}
        </section>
      )}

      {room.phase === 'reveal' && (
        <section className="card">
          <h2>Reveal & Scoring</h2>
          <div className="reveal-grid">
            <div>
              <h3>Final Fusion</h3>
              {room.reveal?.correct && (
                <img src={room.reveal.correct.imageUrl} alt="Final fusion" />
              )}
              <p className="fusion-label">{getFusionLabel(revealFusion)}</p>
              {revealFusion?.headId && revealFusion?.bodyId && (
                <a
                  href={`https://infinite-fusion.net/?headId=${revealFusion.headId}&bodyId=${revealFusion.bodyId}`}
                  target="_blank"
                  rel="noreferrer"
                  className="fusion-link"
                >
                  View fusion stats ↗
                </a>
              )}
            </div>
            <div>
              <h3>Sketch Snapshot</h3>
              {room.drawing?.snapshot ? (
                <div className="snapshot-frame">
                  <img src={room.drawing.snapshot} alt="Sketch snapshot" />
                </div>
              ) : (
                <p>No snapshot captured.</p>
              )}
            </div>
          </div>
          <p>
            Guesser guessed: <strong>{room.guess?.guesses?.join(' & ') || 'N/A'}</strong> · Points awarded:{' '}
            <strong>{room.guess?.pointsAwarded ?? 0}</strong>
          </p>
          <div className="button-row">
            {isHost && (
              <button type="button" onClick={nextRound}>
                Start Next Round
              </button>
            )}
            <button type="button" className="ghost" disabled>
              Generate polished color version (coming soon)
            </button>
          </div>
        </section>
      )}
    </div>
  );
};

export default App;
