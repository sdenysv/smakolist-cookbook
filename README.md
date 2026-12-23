# Smakolist Cookbook

A small Ukrainian-language recipe catalogue for Smakolist. Browse recipes, search by name or ingredient, filter by meal, and open a recipe for ingredients and steps. When the database is empty, the site shows clearly marked examples; they disappear when the first recipe is published. Example photos are loaded from Unsplash.

Public recipe pages offer **зберегти в застосунок**. The link uses `https://open.smakolist.pp.ua/import/<id>` so Safari can hand it to the app from the main cookbook domain. The app opens a preview and, after confirmation, saves an independent local copy without access to edit the original post. If iOS does not open the app, the link redirects to its App Store listing. After installing, users must return to the recipe and tap the link again; the recipe is not automatically carried through installation. Universal Links require the association file at `https://open.smakolist.pp.ua/.well-known/apple-app-site-association`, working DNS, and a released app signed with the matching associated-domain entitlement. iOS or browser preferences can still prevent an installed app from opening automatically.

## Run locally

Requires Node.js 22.13 or newer.

```sh
npm install
npm start
```

Visit http://localhost:3000. Set `PORT` to use another port and `DATABASE_PATH` to choose the SQLite database location (default: `cookbook.sqlite` in the project directory). Recipes and photos are stored in that database. Run `npm test` for API tests.

## Publishing from the app

The Smakolist app can publish a recipe after the user confirms that it will be public. It sends `POST /api/recipes` with `Content-Type: application/json`. The only required field is `name`; omit unavailable fields. The server generates its own ID and creation date. Do not send the app's local `id`, `photoPath`, ingredient IDs, `createdAt`, or any account/user fields. The cookbook address is https://smakolist.pp.ua/.

```json
{
	"name": "Овочевий салат",
	"description": "Простий обід",
	"tags": ["lunch"],
	"category": "Салати",
	"ingredients": [{ "name": "Огірок", "quantity": 1, "unit": "шт" }],
	"steps": ["Нарізати овочі."],
	"cookTimeMinutes": 15,
	"photo": { "contentType": "image/jpeg", "base64": "BASE64_ENCODED_IMAGE_BYTES" }
}
```

Tags can be `breakfast`, `lunch`, `dinner`, or `snack`. Quantity can be a number or `null`. The optional photo must be JPEG, PNG, or WebP, at most 3 MiB decoded. Vercel also limits the complete request body to 4.5 MB. Read the local photo as bytes and base64 encode it; a device path cannot be accessed by the server. The server decodes and re-encodes photos, applying orientation and stripping metadata. Open `/?recipe=<id>` to share the website's recipe view. `GET /api/recipes` lists recipes and `GET /api/recipes/<id>` returns one recipe.

For update support, check that `GET /api/capabilities` returns `{"recipeUpdates":true}`. Before publishing, the app generates a random 32-byte edit key, encodes it as unpadded base64url, saves it securely against the local recipe ID, and sends it in the `Authorization: Bearer <key>` header. A new post returns `201` with the public recipe, `editToken`, and a `Location` header. Retrying the same post with the same key returns the existing recipe and key with `200`; the app can then synchronize its current contents. Store the key privately, never in the recipe data or a share URL. Only its hash is stored on the server.

To update, send the same full recipe payload to `PUT /api/recipes/<id>` with the same bearer key. A successful update returns `200` and keeps the original public ID and creation date. Omitting the photo removes the web photo. Missing or incorrect keys receive `403`. Public GET responses never contain edit keys. Recipes published before this capability have no edit key and cannot be claimed automatically. If a device loses its stored key, editing access cannot be recovered; there is no account-based recovery or deletion workflow.

Only recipe fields are accepted; the server does not store accounts or author information. People can still put personal information into recipe text or the visible contents of a photo, so the app should make publication explicit and let users review what they share. Hosting infrastructure may collect access logs independently.

## Administration

The `/admin` page lets the administrator search published recipes and permanently delete a recipe and its stored photo after confirmation. Deletion does not remove copies already saved in users' apps; external caches or backups may retain earlier copies. Back up the database before deleting anything important.

Admin access is disabled until both environment variables are configured:

- `ADMIN_USERNAME`: a username chosen by the administrator.
- `ADMIN_PASSWORD`: a strong password of at least 16 characters and at most 72 UTF-8 bytes.

In the Vercel project's **Settings → Environment Variables**, add both variables for the Production environment. Mark `ADMIN_PASSWORD` as sensitive, enter it directly in Vercel, and redeploy. Keep the password private; do not put it in source control, shell history, or chat. The server derives a bcrypt hash in memory for login checks and never sends the password to the browser. Open `https://smakolist.pp.ua/admin` to sign in.

The optional `ADMIN_ORIGIN` sets the exact allowed admin origin and defaults to `https://smakolist.pp.ua`. Only HTTPS is accepted on Vercel. For local testing, set it to `http://127.0.0.1:3000` and configure the username and password through your process manager before starting the server.

Admin sessions use secure, HTTP-only cookies on HTTPS and expire after eight hours. Changing the username or password invalidates existing sessions. Login is limited to five attempts per 15 minutes across the whole admin service; repeated attempts by anyone can temporarily block all admin logins. Anonymous recipe submission has separate risks and is not rate-limited by this login limit.

## Deployment

On Vercel, the API uses a Neon PostgreSQL database through the `DATABASE_URL` environment variable. Recipes and photos are stored in that database; configure backups and monitor the database plan's storage limits. The Vercel filesystem is not used for persistence.

For standalone Node hosting, use a **persistent writable disk** and set `DATABASE_PATH` to that disk. Back up the SQLite database, including its photos.

This is an initial implementation, not a production-ready public submission service: anonymous publishing has no moderation queue, spam controls, or submission rate limiting. Add those and an appropriate privacy policy before encouraging public submissions.