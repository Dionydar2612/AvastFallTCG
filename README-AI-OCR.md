# AvastFallTCG AI Card OCR – Gemini availability handling

The OCR flow still runs Typhoon OCR first, then uses Gemini to structure the extracted text.
The Admin review-before-save flow is unchanged; this patch only changes Gemini request reliability.

## Render environment variables

Required:
- `TYPHOON_API_KEY`
- `GEMINI_API_KEY`

Optional:
- `GEMINI_MODEL` (default: `gemini-3.8-flash`)
- `GEMINI_FALLBACK_MODEL` (default: `gemini-3.5-flash-lite`)

If Gemini returns a temporary HTTP 408, 429, or 5xx response, the server retries the primary model with exponential backoff (up to five attempts), then tries the fallback model. A non-temporary error such as an invalid model (404) or invalid API key (401/403) is returned immediately and does not trigger fallback.

The OCR image/text is not persisted by this endpoint. The admin must still review the extracted card fields and explicitly save the card as before.
