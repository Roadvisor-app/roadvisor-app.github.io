# Roadvisor public files

This repo holds the public files of the Roadvisor app. GitHub Pages serves them.

| File | Address |
| :--- | :--- |
| `index.html` | https://roadvisor-app.github.io/ (start page, linked from the App Store) |
| `app-ads.txt` | https://roadvisor-app.github.io/app-ads.txt (proves to Google AdMob that the ads are ours) |
| `fuel.json` | https://roadvisor-app.github.io/fuel.json |
| `privacy.html` | https://roadvisor-app.github.io/privacy.html (the privacy policy of the app, in English, Arabic and Urdu) |

`fuel.json` holds the UAE fuel prices per month, in AED per litre:

```json
{
  "schema": 1,
  "months": [
    { "month": "2026-11", "super98": 4.16, "special95": 4.04, "eplus91": 3.97, "diesel": 4.75 }
  ]
}
```

Rules: oldest month first, each month once, prices from 0.50 to 15.00,
at most one month ahead, at most 10 KB. The app ignores a file that breaks a rule.
