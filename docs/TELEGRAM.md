# Cloud Engine on Telegram

Open [@sautilinkcloud_bot](https://t.me/sautilinkcloud_bot) and send `/start`.

## Check a website

Choose **Check a Website**, send a public domain or URL, then select the check
you want. Results provide navigation to run the check again, open a Full Audit,
or inspect another target.

## Preferences

Use `/settings` to choose report detail, developer-oriented target information
and the start view. Use `/lang en` or `/lang sw` for English or Kiswahili.
Developer Mode provides additional information about the website being checked.

## Useful commands

| Command | Purpose |
| --- | --- |
| `/start` | Open your start view |
| `/help` | Open help and tools |
| `/settings` | Manage your preferences |
| `/lang en`, `/lang sw` | Select a language |
| `/id` | View your Telegram identifiers |
| `/proxy` | Browse current community proxy connections |
| `/proxy status` | View proxy-directory status |
| `/proxy help` | Read connection guidance |
| `/contact` | Open support options |

For proxy details, see the [proxy guide](PROXY_DIRECTORY.md). Visit
[Cloud Engine](https://cloudengine.sautilink.com) for the full website workspace.

## Network discovery

- `/subdomains example.com` — Subdomain Finder
- `/subcheck example.com www.example.com` — Subdomain HTTP / HTTPS
- `/ipinfo 8.8.8.8` — Public IP details
- `/whois example.com` — Domain WHOIS / RDAP
- `/asn AS15169` — ASN Lookup
- `/hosting example.com` — Hosting Provider Detector
- `/cloudflare example.com` — Cloudflare Detector
- `/cdn example.com` — CDN Detector
- `/waf example.com` — Passive WAF Detector

The bot uses the same public APIs as the website, including certificate pagination. Telegram reports are bounded. Full displayed results, DNS verification and CSV export are available in the web tool. Owner DNS inventory comparison remains browser-local.
