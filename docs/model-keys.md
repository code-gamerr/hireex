# Model keys in Hireex Lite

[Русский](ru/model-keys.md)

**No model** (`none`) is the default. You can collect, review and save jobs
without a key. For matching, save a profile and open **Settings → AI & Models**.

1. Choose a [provider and model](lite-mode.md#models-and-cv-reading).
   In local single-user mode, you can use Ollama (`local`) or, on a supported
   Mac, Apple Foundation Models (`apple_local`). The model can run on another
   machine on your private network.
2. For OpenRouter (`own_key`), Hugging Face (`huggingface`) or Workers AI
   (`cloudflare_workers_ai`), supply your own key or token. Workers AI also
   needs an account ID. For `openai_compatible` or `anthropic_compatible`,
   verify the exact endpoint before entering its key.
3. Choose **Save**. **Test model** (`POST /api/llm/test`) sends a short request
   to the saved destination. Remote services may charge you directly.

Remote matching sends profile fields and job text to the selected service.
Remote CV reading requires separate consent for each request.
See [privacy and data use](legal/privacy.md).

## Replace or remove a key

The [settings store](../domain/llm.py) keeps keys in a private file per user.
Privacy exports omit them. [`GET /api/llm/settings`](../app/routes/llm.py)
reports `api_key_configured` for the selected destination.

- Enter a new key and save to replace it. Leaving the field blank keeps the key.
- Choosing `none` stops model calls and preserves saved keys. To remove the
  selected remote connection's key from Hireex, send `{"api_key": null}` to
  `PUT /api/llm/settings` while that connection is selected. Revoke the key
  separately at the provider if needed.
