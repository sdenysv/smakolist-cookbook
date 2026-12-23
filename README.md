# Smakolist Cookbook

A small Ukrainian-language recipe catalogue for Smakolist. Browse recipes, search by name or ingredient, filter by meal, and open a recipe for ingredients and steps. When the database is empty, the site shows clearly marked examples; they disappear when the first recipe is published. Example photos are loaded from Unsplash.

## Run locally

Requires Node.js 22.13 or newer.

```sh
npm install
npm start
```

Visit http://localhost:3000. Set `PORT` to use another port and `DATABASE_PATH` to choose the SQLite database location (default: `cookbook.sqlite` in the project directory). Recipes and photos are stored in that database. Run `npm test` for API tests.

## Publishing from the app

The iOS sharing button is not implemented yet. It can publish by sending `POST /api/recipes` with `Content-Type: application/json`. The only required field is `name`; omit unavailable fields. The server generates its own ID and creation date. Do not send the app's local `id`, `photoPath`, ingredient IDs, `createdAt`, or any account/user fields.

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

Tags can be `breakfast`, `lunch`, `dinner`, or `snack`. Quantity can be a number or `null`. The optional photo must be JPEG, PNG, or WebP, at most 3 MiB decoded. Vercel also limits the complete request body to 4.5 MB. Read the local photo as bytes and base64 encode it; a device path cannot be accessed by the server. The server decodes and re-encodes photos, applying orientation and stripping metadata. A successful response is `201` with the published recipe and a `Location` header. Open `/?recipe=<id>` to share the website's recipe view. `GET /api/recipes` lists recipes and `GET /api/recipes/<id>` returns one recipe.

Only recipe fields are accepted; the server does not store accounts or author information. People can still put personal information into recipe text or the visible contents of a photo, so the app should make publication explicit and let users review what they share. Hosting infrastructure may collect access logs independently.

## Deployment

On Vercel, the API uses a Neon PostgreSQL database through the `DATABASE_URL` environment variable. Recipes and photos are stored in that database; configure backups and monitor the database plan's storage limits. The Vercel filesystem is not used for persistence.

For standalone Node hosting, use a **persistent writable disk** and set `DATABASE_PATH` to that disk. Back up the SQLite database, including its photos.

This is an initial implementation, not a production-ready public submission service: anonymous publishing has no moderation, abuse controls, deletion workflow, or rate limiting. Add those and an appropriate privacy policy before opening the endpoint to the public. The iOS app needs a deployed HTTPS URL before its future share button can use the API.