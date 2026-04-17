# Kai's Arsenal Penalty Shootout

A browser-based penalty shootout game, Arsenal-themed. Answer three Arsenal FC trivia questions correctly to unlock maximum shot power — then beat the keeper.

Live: https://kai.madlani.ai

## Run locally

```bash
python3 -m http.server 5173
# open http://localhost:5173
```

## How it works

- **Trivia round (3 questions).** Multiple choice. Each right answer adds power.
- **Power levels.** 0 right → 25%, 1 → 45%, 2 → 70%, 3 → 100%.
- **Shooting.** Click or tap inside the goal to aim. Low power means the shot wobbles, flies slower, and the keeper reads it more often.
- **Keeper.** Shuffles along the line, jumps at random, then commits a dive when you strike.
- **Best of 5.** Goals and saves are tallied across rounds.

## Stack

Vanilla HTML/CSS/JS with an HTML5 `<canvas>` for the scene. No build step. Deploys straight to Vercel as static output.

## Files

- `index.html` — screens (intro, trivia, shot, final)
- `styles.css` — Arsenal-themed styling
- `trivia.js` — Arsenal FC question bank
- `game.js` — trivia flow, canvas rendering, keeper AI, shot physics
- `assets/` — crest + favicon (SVG)
