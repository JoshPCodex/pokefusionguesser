import React, { useEffect, useMemo, useRef, useState } from 'react';
import { io } from 'socket.io-client';


const pokemonNames = [
  'Bulbasaur',
  'Ivysaur',
  'Venusaur',
  'Charmander',
  'Charmeleon',
  'Charizard',
  'Squirtle',
  'Wartortle',
  'Blastoise',
  'Pichu',
  'Pikachu',
  'Raichu',
  'Eevee',
  'Vaporeon',
  'Jolteon',
  'Flareon',
  'Espeon',
  'Umbreon',
  'Leafeon',
  'Glaceon',
  'Sylveon'
];

const emptyFusionForm = {
  imageUrl: '',
  head: '',
  body: '',
  label: ''
};

const RoleBadge = ({ role }) => {
  const labels = {
    mastermind: 'Criminal Mastermind',
    witness: 'Eye Witness',
    artist: 'Sketch Artist',
    guesser: 'Guesser'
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
    const rect = canvas.getBoundingClientRect();
    const ratio = window.devicePixelRatio || 1;
    canvas.width = rect.width * ratio;
    canvas.height = rect.height * ratio;
    const context = canvas.getContext('2d');
    context.setTransform(ratio, 0, 0, ratio, 0, 0);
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
    const point = getPoint(event);
    setCurrentStroke((prev) => ({
      ...prev,
      points: [...prev.points, point]
    }));
  };

  const endDrawing = () => {
    if (!drawing || !currentStroke) {
      return;
    }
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
        onPointerLeave={endDrawing}
      />
    </div>
  );
};

const App = () => {
  const [socket] = useState(() => io({ path: '/socket.io' }));
  // Persist a stable playerId so reconnects restore roles after refreshes.
  const [playerId, setPlayerId] = useState(() => localStorage.getItem('playerId') || '');
  const [name, setName] = useState('');
  const [roomCode, setRoomCode] = useState('');
  const [room, setRoom] = useState(null);
  const [error, setError] = useState('');
  const [kickedNotice, setKickedNotice] = useState('');
  const [fusions, setFusions] = useState([]);
  const [fusionError, setFusionError] = useState('');
  const [manualFusions, setManualFusions] = useState([
    { ...emptyFusionForm },
    { ...emptyFusionForm }
  ]);
  const [crimeDescription, setCrimeDescription] = useState('');
  const [countdown, setCountdown] = useState(0);
  const [strokes, setStrokes] = useState([]);
  const [guessA, setGuessA] = useState('');
  const [guessB, setGuessB] = useState('');

  const myRole = useMemo(() => room?.roleMap?.[playerId], [room, playerId]);
  const isHost = room?.hostId === playerId;

  useEffect(() => {
    socket.on('roomUpdate', (data) => {
      setRoom(data);
      if (data?.drawing?.strokes) {
        setStrokes(data.drawing.strokes);
      }
    });
    socket.on('errorMessage', (message) => setError(message));
    socket.on('playerIdentity', ({ playerId: newPlayerId }) => {
      if (!newPlayerId) {
        return;
      }
      localStorage.setItem('playerId', newPlayerId);
      setPlayerId(newPlayerId);
    });
    socket.on('kicked', (message) => {
      localStorage.removeItem('playerId');
      localStorage.setItem('kickedName', name.trim());
      setPlayerId('');
      setRoom(null);
      setKickedNotice(message);
    });
    socket.on('fusionsReady', (data) => {
      setFusions(data);
      setFusionError('');
    });
    socket.on('fusionFetchFailed', (message) => setFusionError(message));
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
      socket.off('fusionsReady');
      socket.off('fusionFetchFailed');
      socket.off('drawingUpdate');
      socket.off('witnessTimer');
      socket.off('playerIdentity');
      socket.off('kicked');
    };
  }, [socket, name]);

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
  };

  const startRound = () => socket.emit('startRound');

  const fetchFusions = () => {
    if (!room?.code) {
      return;
    }
    socket.emit('fetchFusions', { code: room.code });
  };

  const submitManualFusions = () => {
    if (!room?.code) {
      return;
    }
    socket.emit('submitManualFusions', { code: room.code, fusions: manualFusions });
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

  const updateManualFusion = (index, field, value) => {
    setManualFusions((prev) => {
      const updated = [...prev];
      updated[index] = { ...updated[index], [field]: value };
      if (field === 'head' || field === 'body') {
        updated[index].label = `${updated[index].head}/${updated[index].body}`;
      }
      return updated;
    });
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
            <input value={name} onChange={(event) => setName(event.target.value)} />
          </label>
          <div className="button-row">
            <button type="button" onClick={createRoom}>
              Create Lobby
            </button>
            <button type="button" onClick={joinRoom}>
              Join Lobby
            </button>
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
          <p>Role: <RoleBadge role={myRole} /></p>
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

      {room.phase === 'mastermind' && myRole === 'mastermind' && (
        <section className="card">
          <h2>Mastermind Setup</h2>
          <p>Fetch two random fusions or use the manual fallback.</p>
          <div className="button-row">
            <button type="button" onClick={fetchFusions}>
              Fetch Random Fusions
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
                  <p>{fusion.label || 'Unknown fusion'}</p>
                </button>
              ))}
            </div>
          )}

          <div className="manual-fallback">
            <h3>Manual fallback</h3>
            <p>Paste two image URLs and optional head/body names.</p>
            {manualFusions.map((fusion, index) => (
              <div key={`manual-${index}`} className="manual-entry">
                <input
                  placeholder="Image URL"
                  value={fusion.imageUrl}
                  onChange={(event) => updateManualFusion(index, 'imageUrl', event.target.value)}
                />
                <input
                  placeholder="Head Pokémon"
                  value={fusion.head}
                  onChange={(event) => updateManualFusion(index, 'head', event.target.value)}
                />
                <input
                  placeholder="Body Pokémon"
                  value={fusion.body}
                  onChange={(event) => updateManualFusion(index, 'body', event.target.value)}
                />
              </div>
            ))}
            <button type="button" onClick={submitManualFusions}>
              Submit Manual Fusions
            </button>
          </div>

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
                <img src={room.drawing.snapshot} alt="Sketch" />
              ) : (
                <p>Loading sketch...</p>
              )}
              <div className="guess-form">
                <label>
                  Guess Pokémon A
                  <input
                    list="pokemon-list"
                    value={guessA}
                    onChange={(event) => setGuessA(event.target.value)}
                  />
                </label>
                <label>
                  Guess Pokémon B
                  <input
                    list="pokemon-list"
                    value={guessB}
                    onChange={(event) => setGuessB(event.target.value)}
                  />
                </label>
                <datalist id="pokemon-list">
                  {pokemonNames.map((nameOption) => (
                    <option key={nameOption} value={nameOption} />
                  ))}
                </datalist>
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
              <p>{room.reveal?.correct?.label || 'Unknown fusion'}</p>
            </div>
            <div>
              <h3>Sketch Snapshot</h3>
              {room.drawing?.snapshot ? (
                <img src={room.drawing.snapshot} alt="Sketch snapshot" />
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
