# Dictionary

A family word game for phones and computers, in the same room or apart.

One player finds a word nobody knows. Everyone else makes up a definition, then the group
votes on which one is real. You score by guessing the real definition, by fooling other
people, and by being voted funniest. Every game is saved in a searchable archive.

## Play on your own computer

You need [Node.js](https://nodejs.org) 24.11 or later.

1. Run `npm install`.
2. Copy `.env.example` to `.env.local`. It holds a practice passcode.
3. Run `npm run dev` and open the address it prints.

Each browser tab can be a different player, and a game needs at least three.

## Put your own copy online

It runs on [Cloudflare Workers](https://workers.cloudflare.com), so you need a Cloudflare
account.

1. Copy `.env.example` to `.env.online` and change `FAMILY_PASSCODE` to your own passcode.
   Everyone with the passcode can see the whole archive, so use several random words.
2. Run `npx cf auth login` to sign in to Cloudflare.
3. Run `npm run deploy`. It prints your game's address.

To change the passcode later, edit `.env.online` and deploy again. That signs everyone out
but keeps saved games. Git ignores `.env.local` and `.env.online`, so never force-add them.

## Where things are

- `src/engine.ts`: the rules of the game, with no hosting code
- `src/room.ts`: one live game, which sends each player only what they may see
- `src/family.ts`: the player list and the permanent archive
- `src/index.ts`: sign-in and the addresses the app calls
- `web/`: the screens

`npm test` runs the tests and `npm run check` looks for mistakes in the code.

## License

[MIT](LICENSE)
