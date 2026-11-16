# What Was Here
This is our Python project for looking at Hoboken parcel data with maps from 1891 and 1951. The parcel CSV is from the New Jersey Office of GIS. We only have two historical block records so far and will add more as we read more map sheets.
Run the Python app with these commands:
```bash
python3 -m venv .venv
source .venv/bin/activate
python -m pip install -r requirements.txt
python app.py
```
Then open http://127.0.0.1:8050 in a browser.
There are five optional tests for the CSV, filters, and coordinates. Run them with:
```bash
source .venv/bin/activate
python -m pytest
```
The older Next.js map is extra. Run it in another terminal with:
```bash
npm install
npm run dev
```
Then open http://localhost:3000 in a browser.
