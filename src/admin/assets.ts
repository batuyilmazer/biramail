// The console's pages, script and styles, served under /console. No build step: the script is
// put together here from its parts and stays under the strict CSP (no inline script or style).

import { language, t, tf } from '../i18n/index.js'
import { TR } from '../i18n/tr.js'
import { baseDomain } from '../lib/base-domain.js'
import { brandName, PRODUCT, SDK_PACKAGE } from '../lib/brand.js'
import { APP_PAGES_JS } from './app-pages.js'
import { CAMPAIGN_PAGES_JS } from './campaign-pages.js'
import { ICONS } from './icons.js'
import { KIT_JS } from './kit.js'
import { SHELL_JS } from './shell.js'
import { SYSTEM_PAGES_JS } from './system-pages.js'

export { PANEL_CSS } from './styles.js'

export const escapeHtml = (s: string) => s.replace(/[&<>"']/g, (ch) => `&#${ch.charCodeAt(0)};`)

const svg = (name: string) =>
  `<svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${ICONS[name]}"/></svg>`

const head = (title: string) =>
  `<!doctype html>
<html lang="${language()}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light dark">
<title>${escapeHtml(title)}</title><link rel="stylesheet" href="/console/app.css"></head>`

/** Said wherever an invite code is typed: which email address to give with it. */
export const ownEmailNote = () =>
  escapeHtml(
    tf(
      'Enter an email address you already use (e.g. Gmail). The code is bound to it and your later sign-in links go there. Addresses ending in {domain} are not accepted.',
      { domain: baseDomain() ?? '' },
    ),
  )

export function loginHtml(opts: { error?: string; info?: string; next?: string } = {}): string {
  const next = opts.next ? `<input type="hidden" name="next" value="${escapeHtml(opts.next)}">` : ''
  const msg = opts.error
    ? `<p class="callout err" role="alert">${escapeHtml(opts.error)}</p>`
    : opts.info
      ? `<p class="callout ok" role="status">${escapeHtml(opts.info)}</p>`
      : ''
  return `${head(`${brandName()} · ${t('sign in')}`)}
<body class="login"><main class="login-col">
<div class="brand"><b>${svg('mail')}</b>${escapeHtml(brandName())}</div>
${msg}
<form method="post" action="/console/login/email" class="card login-card">
<h1>${t('Sign in with email')}</h1>${next}
<p class="muted">${t('We send you a link that signs you in. No password needed.')}</p>
<label class="field"><span>${t('Email')}</span><input type="email" name="email" autocomplete="email" required autofocus></label>
<button type="submit" class="btn primary">${t('Send link')}</button>
</form>
<div class="card login-more">
<details open><summary>${t('First sign-in with an invite code')}</summary>
<form method="post" action="/console/login/pass" class="login-card">${next}
<p class="muted">${ownEmailNote()}</p>
<label class="field"><span>${t('Invite code')}</span><input name="code" autocomplete="off" required placeholder="BIRA-XXXX-XXXX-XXXX-XXXX"></label>
<label class="field"><span>${t('Your own email address')}</span><input type="email" name="email" autocomplete="email" required></label>
<button type="submit" class="btn primary">${t('Sign in')}</button>
</form></details>
<details><summary>${t('Administrator sign-in')}</summary>
<form method="post" action="/console/login/admin" class="login-card">${next}
<label class="field"><span>Admin token</span><input type="password" name="token" autocomplete="current-password" required></label>
<button type="submit" class="btn primary">${t('Sign in')}</button>
</form></details>
</div>
</main></body></html>`
}

/** The one-time page that shows an API key made over MCP (a POST takes it, so link previews cannot). */
export function revealHtml(opts: {
  token: string
  label?: string
  secret?: string
  error?: string
}): string {
  const body = opts.error
    ? `<p class="callout err" role="alert">${escapeHtml(opts.error)}</p>`
    : opts.secret
      ? `<p class="muted">${t('Copy it now: this page will not show it again.')}</p>
<label class="field"><span>${escapeHtml(opts.label ?? '')}</span><input readonly value="${escapeHtml(opts.secret)}" autofocus></label>`
      : `<p class="muted">${t('An AI assistant created this API key for you. It opens once.')}</p>
<form method="post" action="/console/reveal/${escapeHtml(opts.token)}">
<button type="submit" class="btn primary">${t('Show the key')}</button></form>`
  return `${head(`${brandName()} · API key`)}
<body class="login"><main class="login-col">
<div class="brand"><b>${svg('mail')}</b>${escapeHtml(brandName())}</div>
<div class="card login-card"><h1>API key${opts.label && !opts.secret ? ` · ${escapeHtml(opts.label)}` : ''}</h1>
${body}
<p><a href="/console">${t('Open the console')}</a></p></div>
</main></body></html>`
}

export const panelHtml = () => `${head(brandName())}
<body class="shell" data-brand="${escapeHtml(brandName())}" data-lang="${language()}" data-product="${PRODUCT}" data-sdk="${SDK_PACKAGE}">
<aside>
<div class="brand"><b>${svg('mail')}</b>${escapeHtml(brandName())}<button type="button" id="closeMenu" class="icon-btn" aria-label="${t('Close')}">${svg('x')}</button></div>
<div id="switch"></div>
<nav id="nav" aria-label="${t('Menu')}"></nav>
<div class="user"><span id="who"></span><form method="post" action="/console/logout"><button class="icon-btn" aria-label="${t('Sign out')}" title="${t('Sign out')}">${svg('logout')}</button></form></div>
</aside>
<div class="page"><header class="top"><button type="button" id="menu" class="icon-btn" aria-label="${t('Menu')}">${svg('menu')}</button><nav id="crumb" aria-label="${t('You are here')}"></nav></header>
<main id="main"></main></div>
<dialog id="drawer" aria-label="${t('Menu')}"></dialog>
<div id="toast" role="status" popover="manual"></div>
<script src="/console/app.js"></script>
</body></html>`

/** Order matters: the kit is used by every page, and the shell starts the console at its end. */
export const PANEL_JS = `'use strict'
const TR = ${JSON.stringify(TR)}
const ICONS = ${JSON.stringify(ICONS)}
${KIT_JS}
${SYSTEM_PAGES_JS}
${APP_PAGES_JS}
${CAMPAIGN_PAGES_JS}
${SHELL_JS}`
