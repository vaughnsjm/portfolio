# Deadbolt

A local password helper in one file. Open `dist/Deadbolt.html` in any browser.

- **Strengthen**: type a password, see how it holds up, get three stronger versions.
- **Check-up**: open a CSV export from any password app. It finds common, reused, weak and lookalike passwords, worst first, with a replacement for each.

## Privacy

The page's content security policy blocks background network requests. Nothing is stored; closing the page forgets everything. The CSV you export is plain text, so delete it when you finish.

## Limits

- It cannot read a password app directly or change passwords for you.
- It checks against a built-in list of common passwords, not a live database of breaches.

## Working on it

Needs Node 22 or later; nothing to install.

    node build.mjs                     # writes dist/Deadbolt.html
    node --test test/engine.test.mjs   # engine tests
    node test/browser.cjs              # drives the built page (needs Playwright)

`src/engine.js` holds the logic, `src/ui.js` the interface, `vendor/` the bundled third-party files.
