# PokeFusion Guesser

A multiplayer drawing + deduction game inspired by Pokémon Infinite Fusion. This project is built for **Docker-first local development** (no local Node installs required).

## What you get

- **4-player multiplayer lobby** with short room codes
- **Role rotation** every round (Mastermind → Witness → Artist → Guesser)
- **Live drawing canvas** synced via Socket.IO
- **Timed witness viewing** (20 seconds)
- **Scoring system** based on exact and evolution-line matches
- **Random fusion fetching with Playwright** + manual fallback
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
- **Client (React + Vite)** → http://localhost:5173
- **Server (Express + Socket.IO)** → http://localhost:3000

## 3) Open the app
Open your browser to:

```
http://localhost:5173
```

---

# How to use the game

1. Open the app in **four browser windows** (or devices).
2. Enter a name and **Create Lobby** in one window.
3. Copy the room code and **Join Lobby** in the other three windows.
4. The host clicks **Start Round**.
5. Follow the on-screen role instructions.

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

# Playwright Fusion Fetching

The server uses **Playwright (headless Chromium)** to fetch random fusions from https://infinite-fusion.net.

If Playwright fails (site layout changes, rate limits, etc.), the Mastermind can **paste two image URLs** manually and optionally type the head/body Pokémon names.

---

# Repo Structure

```
/
  client/   # React + Vite frontend
  server/   # Express + Socket.IO backend
  docker-compose.yml
```

---

# Environment Variables

These are already wired in `docker-compose.yml`, but this is how they are used:

- **VITE_SERVER_URL** → tells the client where the Socket.IO server lives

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

**Playwright can't fetch fusions**
- Use the manual fallback in the Mastermind screen.

**My drawing isn't showing up**
- Only the Sketch Artist can draw. The Witness ends the drawing stage.

---

# Development Tips

- Client code: `client/src`
- Server code: `server/src`
- Server data: `server/data`

Happy guessing!
