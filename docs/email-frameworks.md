# Writing emails with React and other frameworks

You can build emails as components and send them through biramail. Components are rendered to
HTML **in your own app**, with the framework's own server renderer. The biramail server only
receives finished HTML: it never runs your code and calls no outside rendering service.

## React (SDK support)

Install React next to the SDK (`react` and `react-dom` are optional peer dependencies, so apps
without React don't get them):

```sh
npm install biramail react react-dom
```

Pass the element as `react`. The SDK renders it with `react-dom/server` and sends `html` plus a
generated plain-text part (your own `text` wins):

```tsx
import { Biramail } from 'biramail'

function Welcome({ name }: { name: string }) {
  return (
    <html lang="en">
      <body style={{ fontFamily: 'sans-serif' }}>
        <h1>Hi {name}</h1>
        <a href="https://shop.example.com/start">Get started</a>
      </body>
    </html>
  )
}

const mail = new Biramail(process.env.BIRAMAIL_API_KEY!, { baseUrl: process.env.BIRAMAIL_BASE_URL })
await mail.emails.send({ from: 'Shop <hello@shop.example.com>', to: 'jane@example.org', subject: 'Welcome', react: <Welcome name="Jane" /> })
```

`react` also works in `batch.send`, `broadcasts.create` / `update`, and stored templates. For
templates and broadcasts, put placeholders in with `v()`; the server fills them per recipient:

```tsx
import { Biramail, v } from 'biramail'

const Shipped = () => (
  <div>
    <h1>On its way, {v('first_name', 'friend')}</h1>
    <a href={v('tracking_url')}>Track your order</a>
  </div>
)

// e.g. in scripts/push-templates.tsx, run with `npx tsx scripts/push-templates.tsx` in CI
await mail.templates.push({
  name: 'order_shipped',
  languages: {
    en: { subject: 'Your order is on its way', react: <Shipped /> },
    tr: { subject: 'Siparişin yolda', react: <ShippedTr /> },
  },
})
```

`templates.push` creates the template or replaces its content, so the same script can run on
every deploy. Then send it by name: `template: { name: 'order_shipped', variables: {...} }`.

Component libraries such as `@react-email/components` work too, because they render to plain
HTML with `react-dom/server`; you don't need their `render` package. `renderEmail(element)` is
exported if you want the HTML yourself.

## Other frameworks

Every major framework has a server renderer. Render to a string and pass it as `html` (or use it
as a stored template's `html`):

```ts
// Vue
import { createSSRApp } from 'vue'
import { renderToString } from 'vue/server-renderer'
const html = await renderToString(createSSRApp(Welcome, { name: 'Jane' }))

// Svelte 5
import { render } from 'svelte/server'
const { body: html } = render(Welcome, { props: { name: 'Jane' } })

// Solid
import { renderToString } from 'solid-js/web'
const html = renderToString(() => <Welcome name="Jane" />)

// Astro (4.9+): the container API
import { experimental_AstroContainer as AstroContainer } from 'astro/container'
const html = await (await AstroContainer.create()).renderToString(Welcome, { props: { name: 'Jane' } })

// Angular: renderApplication from @angular/platform-server
```

```ts
await mail.emails.send({ from, to, subject: 'Welcome', html })
```

Email clients support only a subset of HTML and CSS: use inline styles and table layouts, and
check the result with a preview (`POST /v1/templates/preview`, or the console's preview).
