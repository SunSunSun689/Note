// Use this application's TypeScript projects for staged changes in this directory.
module.exports = {
    '*.{ts,tsx}': () => [`pnpm --dir "${__dirname}" build`, `pnpm --dir "${__dirname}" test`],
}
