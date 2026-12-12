# Who's Tunes 🎵

A Jackbox-style music guessing party game. One screen (the TV) hosts, everyone else joins on their phones with a 4-letter room code.

**Alpha build.**

## How a round works
1. The host spins the wheels (genre, decade, anything you type in).
2. Everyone secretly picks a YouTube song that fits.
3. Songs play one at a time. Everyone guesses who picked it, then discusses.
4. Slow reveal on the TV: who voted for whom, then whose song it was.
5. Wrong guessers drink, and the song's owner drinks once for each person who found them out.
6. When one song is left, no guess is needed. It plays while the round's drink stats show.

## Run it on your computer
Needs [Node.js](https://nodejs.org) 18 or newer.

```
npm install
npm start
```

Open `http://<your-computer-ip>:3000` and pick **Host a game** (TV or computer) or **Join a game** (phones, same Wi-Fi, then enter the room code).

## Deploy (Render)
- Build command: `npm install`
- Start command: `npm start`

Rooms live in memory, so restarting the server ends any running game.

## Notes
- Songs play through YouTube's embedded player. Some videos block embedding; the host page has a "song window" option that plays them on youtube.com instead.
- The host page's 🪟 button, volume slider and edit-wheels screen are on the TV page.
