# The Boulder

Everyone on the internet is pushing the same boulder up one endless mountain.
Hold PUSH to help, let go to catch your breath. Or join the rollers and push it
back down. Runs in any phone or desktop browser: no account, no download.

## Run it

You need Node.js 18 or newer.

```
npm install
npm start
```

Then open http://localhost:3000.

To play on a phone on the same Wi-Fi, open `http://<your PC's IP address>:3000`
on the phone (`ipconfig` shows the address; Windows may ask once to let Node
through the firewall). Open it in two tabs or on two devices to see each other.

## How the game works

- One boulder, one slope, shared by everyone connected to the server.
- Pushers stand below the boulder, rollers above it. Only blobs touching the
  boulder (or the blob in front of them) count, so you have to walk up to it.
- Holding PUSH drains your stamina in about 7 seconds. Tired blobs barely
  help, so people have to take turns.
- Gravity grows with the crowd, and some stretches are steeper. The 30 m below
  every named gate is a wall that needs a real crowd.
- The boulder can slide back, but never below the last 50 m wedge.
- When few people are online, a handful of bots keep the scene alive. Bots can
  hold the line but never move the boulder up on their own, and they are not
  counted as online or on the leaderboard.
- The country leaderboard resets every day at 00:00 UTC. The altitude never
  resets.

Controls: hold the PUSH button (or Space), drag on the scene (or A / D, arrow
keys) to walk, Enter to chat.

## Settings

Set these as environment variables before `npm start`.

| Variable      | Default | What it does                                                        |
| ------------- | ------- | ------------------------------------------------------------------- |
| `PORT`        | 3000    | Port to listen on                                                   |
| `HOST`        | all     | Network address to listen on                                        |
| `CHAT`        | on      | `off` turns free text chat off; the quick shouts stay               |
| `MAX_PLAYERS` | 1500    | Connections beyond this get a "mountain is full" message            |
| `MAX_PER_IP`  | 8       | Connections allowed from one address                                |
| `CROWD`       | 0       | Simulated players for the early days, for example `1000` (see below) |
| `TRUST_PROXY` | off     | `1` when behind a proxy or Cloudflare (see below)                   |
| `DATA_DIR`    | `data`  | Where `state.json` (altitude, today's countries) is saved           |

Game feel (speeds, stamina, gravity, gates, bot counts) is in the `CONFIG` and
`GATES` blocks at the top of `world.js`.

## Launch crowd

A new game with an empty hill is hard to start. `CROWD=1000` adds about a
thousand simulated players:

- They look like players, not like the grey bots, and they are counted in
  "online" and in "pushing" and "rolling it back". Visitors cannot tell them
  from people, so decide for yourself how long you want that.
- The number moves between roughly three quarters and one and a quarter of
  what you set. About 36% are rollers; that share comes and goes, with a short
  roller raid every few minutes, so the boulder slides back now and then.
- A simulated pusher and a simulated roller are equally strong, so the two
  numbers on screen say which way it goes. The boulder's own weight counts
  too: with `CROWD=1000` the pushers have to lead by about 70 on ordinary
  slope and by about 130 on a steep stretch before it climbs.
- The whole crowd is worth a few real people (one real person pushes as hard
  as about 170 simulated ones). On its own the crowd gains roughly 17 m a
  minute; one real person pushing makes that about 25, three people about 40.
- It only moves while somebody has the page open. With nobody there the
  boulder waits.
- The country leaderboard still counts real people only, and so does
  `online` in `/api/state` (the simulated ones are under `crowd`).

Set `CROWD=0` (or remove it) to go back to the handful of bots. The numbers
that shape the crowd are at the top of `world.js` (`crowdForce`,
`crowdRollShare`).

## Putting it online

It is one Node process that serves the page and the WebSocket, so any host that
runs Node and allows WebSockets works (a small VPS, Render, Railway, Fly.io).

- Run **one** instance. The boulder lives in that process's memory; two
  instances would be two different boulders.
- Keep the `data` folder on a disk that survives restarts, or the altitude
  starts again from 0 m after every deploy. The state is saved every 10
  seconds and on shutdown.
- Serve it over HTTPS (the page then uses `wss://` by itself). The Share
  button and the copy-link button need HTTPS on phones.
- Behind a proxy or Cloudflare, set `TRUST_PROXY=1`. The per-address limit then
  uses the visitor's real address, and with Cloudflare the player's country is
  filled in from the `CF-IPCountry` header. Do not set it when the server is
  reachable directly, because visitors could then fake those headers.
- Players pick their own country on the join screen unless Cloudflare fills it
  in, so the leaderboard is for fun, not proof.

### With Docker or Coolify

The `Dockerfile` builds a small image that runs the server as a non-root user.

```
docker build -t the-boulder .
docker run -d -p 3000:3000 -v boulder-data:/app/data the-boulder
```

In Coolify, add the Git repository as a new resource and set:

| Setting             | Value                                                    |
| ------------------- | -------------------------------------------------------- |
| Build pack          | Dockerfile                                               |
| Port                | 3000                                                     |
| Domain              | `https://your-domain`                                    |
| Persistent storage  | a volume mounted on `/app/data`                          |
| Environment         | `TRUST_PROXY=1`, and `CHAT=off` unless you moderate chat; `CROWD=1000` for the launch crowd |
| Instances           | 1                                                        |

The image has its own health check on `/healthz`. After the first deploy, open
`https://your-domain/api/state`: `"saves": true` means the volume is writable
and the altitude will survive the next deploy.

## Chat moderation

Free chat is the part most likely to cause trouble on a public launch.

- `CHAT=off` leaves only the built-in shouts ("HEAVE!", "hold the line", ...).
- `data/badwords.txt` (one word per line) is read at start; matches are
  replaced with stars in chat and names. The file is not included, so the
  filter is empty until you add one.
- Built in: 60 characters per message, one message per 1.5 seconds, 16
  character names, links are not clickable.

## Tests

```
npm test
```

runs the physics tests in `test/world.test.js`.

For a crowd test, start a server that allows many connections from one
address, then point the crowd at it:

```
MAX_PER_IP=1000 PORT=3111 npm start
node tools/crowd.js 150 20 ws://localhost:3111/ws
```

(In PowerShell: `$env:MAX_PER_IP=1000; $env:PORT=3111; npm start`.)

## Promo clip

```
node tools/clip.js --url boulder.example.com
```

(or `npm run clip` for one without an address)

records a 16-second vertical video (1080x1920 MP4, no sound) for X, Reels or
Shorts and saves it as `promo/boulder-vertical.mp4`. It needs Chrome or Edge
and `npm install` (the two dev dependencies are only for this). The clip shows
the real game on a private copy of the server, with a simulated crowd that
follows a short script. `--url` is the address shown on the end card; leave it
out for "Play free in your browser".

## Files

- `server.js`: web server, WebSocket messages, limits, saving
- `world.js`: the simulation (no network code, so it can be tested)
- `public/index.html`, `style.css`, `game.js`: the page, the drawing, the controls
- `public/flags.js`: small drawn flags (flag emoji do not show on Windows)
- `tools/crowd.js`: fake players for load testing
- `tools/clip.js`: records the promo clip
