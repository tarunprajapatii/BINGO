# Number Bingo - Multiplayer (Node.js)

Real-time multiplayer number bingo (5x5 up to 10x10). No database, no npm packages - only Node.js 18+.

## Files
- `server.js` - game server (rooms, boards, turns, winner check). The server decides everything.
- `public/index.html` - the whole frontend: home, lobby (host + players), game board, winner screen.
- `demo/play-preview.html` - offline demo: play alone against 3 bots (just double-click it, no server needed).
- `bots.js` - test helper: joins your room as bot players and plays automatically (see below).
- `package.json` - lets hosts like Render run `npm start`.

## Run locally
    node server.js
Open http://localhost:3000 in 2+ browser windows.

## How the game works
- Host creates a room and shares the 5-letter code. 2 to 10 players can join.
- Host picks the grid size (5x5 default, up to 10x10; numbers 1 to size*size) and lines needed to win (1 to 10, default 5). Changing the size reshuffles everyone's board.
- In the lobby you can Shuffle or tap two squares to swap. Boards lock when the host starts.
- Turn-based: host plays first. On your turn tap a number; it is marked on every board. Finished players are skipped.
- A player finishes exactly when they reach the chosen number of lines; their count never goes above it.
- Ranking = order of finishing: whoever completes the lines first is 1st, next is 2nd, and so on. If several players complete on the same pick, the player whose turn it was is ranked first, then the others in turn order.
- The game ends when only one player is still unfinished. Podium, confetti, and the winner's board are shown. Host can press Play again.
- Player list: every player has an exit icon on their own row; the host has a kick icon on other players' rows. If the host leaves, the next player becomes host.
- Refreshing the page rejoins the same room and board.

## Test with bots
1. Start the server (`node server.js`), open http://localhost:3000, enter your name and Create room.
2. In another terminal run: `node bots.js ROOMCODE 3` (3 bots; use 1 to 9). Optional: `node bots.js ROOMCODE 3 localhost:3000 1500` (host:port and delay in ms).
3. Bots appear in the player list. Press Start game; the bots pick random numbers on their turn.
4. You can kick a bot with the kick icon to test removal.
Run the bots BEFORE pressing Start (players cannot join once the game has started).

## Go live (Render, free)
1. Put these files in a GitHub repository.
2. render.com -> New -> Web Service -> pick the repo.
3. Runtime Node, Build `npm install`, Start `npm start`, plan Free -> Create.
4. Share the `https://....onrender.com` link.

Notes: rooms live in server memory, so a restart ends running games. The free plan sleeps when idle (first load can take ~1 minute).
