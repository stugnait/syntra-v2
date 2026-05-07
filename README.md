# CS2 Demo Analyzer — Django + Next.js + demoparser2

MVP проєкт:

- Django API
- SQLite
- token auth
- upload `.dem`
- parsing через `demoparser2`
- Dashboard
- Radar replay
- Demos tab

## Backend

```bash
cd backend
python -m venv .venv
.venv\Scripts\activate
pip install -r requirements.txt
python manage.py migrate
python manage.py runserver 127.0.0.1:8000
```

## Frontend

```bash
cd frontend
copy .env.local.example .env.local
npm install
npm run dev
```

Open:

```txt
http://localhost:3000
```

### Ngrok

For local sharing, expose the Next.js frontend, not Django directly:

```bash
ngrok http 3000
```

Keep `frontend/.env.local` like this so browser requests use the same ngrok origin and Next.js proxies API calls to Django:

```txt
NEXT_PUBLIC_API_URL=
BACKEND_URL=http://127.0.0.1:8000
```

Restart `npm run dev` after changing `.env.local`.

## Важливо

Parser тепер не AWPy, а `demoparser2`.

Основний файл:

```txt
backend/demos/services/parse_demo.py
```

Map projection fallback:

```txt
backend/demos/services/map_projection.py
backend/map_data/cs2_map_data.json
```

Radar PNG треба кидати в:

```txt
backend/maps/
```

Приклади назв:

```txt
backend/maps/de_ancient.png
backend/maps/de_ancient_radar.png
backend/maps/de_ancient_radar_psd.png
```

Якщо після зміни parser-а відкриваєш стару демку з Demos — вона не оновиться автоматично. Треба upload demo заново, бо parsed result лежить у SQLite.
"# syntra-v2" 
