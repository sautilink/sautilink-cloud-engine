# Subdomain details

Individual HTTP/HTTPS checks probe only the public hostname root, using HEAD (GET fallback for 405/501), never following redirects. The public DNS guard is applied before outbound requests. DNS validation cannot pin Cloudflare fetch to a resolved address, so the existing DNS rebinding limitation applies. No bulk HTTP checks are performed.

IP details include BGP origin, allocation registry and reverse DNS. Domain and IP registration records are retrieved via the IANA RDAP bootstrap registries; registrar/private contact data is not exposed. An exact subdomain may not have an independent registration. Some TLDs or registries do not provide an HTTPS RDAP service or may redirect requests; those lookups are reported as unavailable rather than guessed.

Optional country-level IP geolocation: set IPINFO_TOKEN as an encrypted Cloudflare Pages environment variable (production and preview as required), then redeploy. IPinfo Lite data is attributed in the UI. Without this token, the UI distinguishes geolocation as unavailable and shows registry country separately. Never publish the token in source code. Lite provides country/continent, not city or precise coordinates.
