/** The page on Cloudflare: the files come from `dist/`, and this only answers for the relay. */
import { relay } from "../../sdk/relay.js";

export default {
  async fetch(request, { LIMIT }) {
    const { success } = await LIMIT.limit({ key: request.headers.get("cf-connecting-ip") ?? "" });
    if (!success) return new Response("Too many requests. Try again in a minute.", { status: 429 });
    try {
      const answer = await relay(new URL(request.url).pathname);
      if (!answer) return new Response("Not found", { status: 404 });
      return new Response(answer.body, {
        status: answer.status,
        headers: { "content-type": "application/octet-stream" },
      });
    } catch {
      return new Response("Copernicus does not answer", { status: 502 });
    }
  },
};
