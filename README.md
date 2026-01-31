# PokeFusion Guesser

A multiplayer drawing + deduction game inspired by Pokémon Infinite Fusion. This project is built for **Docker-first local development** (no local Node installs required).

## What you get

- **4-player multiplayer lobby** with short room codes
- **Role rotation** every round (Mastermind → Witness → Artist → Guesser)
- **Live drawing canvas** synced via Socket.IO
- **Timed witness viewing** (20 seconds)
- **Scoring system** based on exact and evolution-line matches
- **Random fusion fetching** with jsDelivr sprite pairs + auto reroll
- **Docker Compose** setup for one-command startup

---

# Quick Start (Docker-only)

> **You only need Docker Desktop + a terminal.**

## 1) Start Docker Desktop
Make sure Docker Desktop is running before continuing.

## 2) Build + run the app
From the repo root:

```bash
docker compose up --build
```

This will start:
- **Reverse proxy (Nginx)** → http://localhost:8080 (single entrypoint)
- **Client (React + Vite)** → internal service
- **Server (Express + Socket.IO)** → internal service
- **Cloudflare Quick Tunnel** → public URL printed in logs

## 3) Open the app
Open your browser to:

```
http://localhost:8080
```

If you want to share with friends over the internet, copy the **Cloudflare quick tunnel URL** from logs:

```bash
docker compose logs -f cloudflared
```

Look for a line like:

```
https://random-words.trycloudflare.com
```

---

# How to use the game

1. Open the app in **four browser windows** (or devices).
2. Enter a name and **Create Lobby** in one window.
3. Copy the room code and **Join Lobby** in the other three windows.
   - If the lobby is full, you can choose **Join as Spectator**.
4. The host clicks **Start Round**.
5. Follow the on-screen role instructions.

---

# Quick Verification Checklist

After `docker compose up --build`, verify:

1. **Logs show Cloudflare URL**
   ```bash
   docker compose logs -f cloudflared
   ```
   You should see a `https://*.trycloudflare.com` URL.

2. **Local browser test**
   - Open http://localhost:8080
   - Click **Create Lobby** → you should see a room code and yourself in the player list.

3. **Remote browser test**
   - Share the Cloudflare URL with a friend.
   - They should be able to **Join Lobby** using the room code.
   - Try drawing and confirm both sides see strokes in real time.

---

# Detailed Docker Guide (Beginner Friendly)

## ✅ Start the app

```bash
docker compose up --build
```

## ✅ Stop the app

In the terminal running Docker Compose, press:

```
Ctrl + C
```

Then cleanly stop containers:

```bash
docker compose down
```

## ✅ View logs

```bash
docker compose logs -f
```

## ✅ Rebuild after changes

```bash
docker compose up --build --force-recreate
```

## ✅ Open a shell inside a container

Server container:

```bash
docker compose exec server bash
```

Client container:

```bash
docker compose exec client sh
```

> Use `exit` to leave the shell.

---

# Random Fusion Fetching

The server now generates random fusion pairs using the **jsDelivr Infinite Fusion sprite repository** and a local Pokédex mapping (1–501). When the Mastermind clicks **Fetch Random Fusions**, the server returns two URLs:

```
https://cdn.jsdelivr.net/gh/fusiondex-org/infinite-fusion-graphics/custom/X.Y.png
https://cdn.jsdelivr.net/gh/fusiondex-org/infinite-fusion-graphics/custom/Y.X.png
```

If a sprite is missing, the server will automatically reroll up to 10 times so the button “just works.”

---

# Repo Structure

```
/
  client/   # React + Vite frontend
  server/   # Express + Socket.IO backend
  docker-compose.yml
```

---

# Networking model (important for tunnels)

The app now uses **same-origin Socket.IO** (no hardcoded `localhost:3000`). The reverse proxy routes `/socket.io` and `/api` to the server container, so both local and Cloudflare tunnel access work without changing client code.

---

# Notes for Beginners

- You should **not** install `node_modules` on your Mac.
- All dependencies are installed inside Docker containers.
- If something seems stuck, run:
  ```bash
  docker compose down
  docker compose up --build
  ```

---

# Troubleshooting

**I can't join a room**
- Make sure the host is already running the lobby and the room code is correct.
- If you are using the tunnel, make sure everyone uses the **same Cloudflare URL**.

**Sprite not available**
- Click **Fetch Random Fusions** again to reroll.

**Chat seems paused**
- The Guesser’s chat pauses during the Witness/Drawing/Guessing phases. It resumes after the Guesser submits their guess and shows any missed messages.

**My drawing isn't showing up**
- Only the Sketch Artist can draw. The Witness ends the drawing stage.

---

# Development Tips

- Client code: `client/src`
- Server code: `server/src`
- Server data: `server/data`

Happy guessing!
