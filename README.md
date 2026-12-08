# ShareMe

ShareMe is a location-based sharing app built with React + Vite, using Supabase for authentication.

## Run locally

```bash
npm install
npm run dev
```

Create a `.env` file with your Supabase project values (never commit it):

```
VITE_SUPABASE_URL=https://your-project.supabase.co
VITE_SUPABASE_ANON_KEY=your-publishable-key
```

## Deploy

Pushing to `main` deploys to GitHub Pages via `.github/workflows/deploy.yml`.
Set the repository variables `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY`
in GitHub under Settings > Secrets and variables > Actions > Variables.
