// The contract for a service that turns speech into words, and the one that is built in. Without any, the browser does
// it by itself, see ui/voice.ts, and nothing here is used.
import type { Env } from "./agent";

export interface Speech {
  name: string;
  /** Whether it can be used here. null: it can't. Asked by each page, so it has to be quick. */
  find(env: Env): Promise<FoundSpeech | null> | FoundSpeech | null;
}
export interface FoundSpeech {
  /** Where the sound goes, such as the name of a service. People read it while they speak. */
  label: string;
  /** Gives back what was said. Throwing means it failed, and people see the error's message. */
  hear(sound: Sound): Promise<string>;
}
export interface Sound {
  /** One recording: WAV, 16 bits, 16 kHz, one channel. It isn't kept anywhere. */
  wav: Uint8Array;
  /** What the person speaks, such as "en-ZA". null: nobody knows, or it can be one of several. */
  language: string | null;
  signal: AbortSignal;
}

const OPENAI = "https://api.openai.com/v1";
const setting = (env: Env, name: string) => { const value = env[name]; return typeof value === "string" && value.trim() ? value.trim() : undefined; };
const hostOf = (base: string) => { try { return new URL(base).host; } catch { return "The speech service"; } };

/**
 * Anything that speaks OpenAI's audio transcriptions: whisper.cpp or another server on this machine, Groq, OpenAI. It has
 * settings of its own. A key for answers doesn't switch it on, because nobody has said then that sound may go there.
 */
export const transcriptions: Speech = {
  name: "transcriptions",
  find(env) {
    const address = setting(env, "SPEECH_BASE_URL"), key = setting(env, "SPEECH_API_KEY");
    if (!address && !key) return null;
    const base = (address ?? OPENAI).replace(/\/+$/, ""), label = base === OPENAI ? "OpenAI" : hostOf(base);
    return {
      label,
      async hear({ wav, language, signal }) {
        const form = new FormData();
        form.set("file", new File([wav], "speech.wav", { type: "audio/wav" }));
        form.set("model", setting(env, "SPEECH_MODEL") ?? "whisper-1");
        form.set("response_format", "json");
        if (language) form.set("language", language.split("-")[0]!.toLowerCase());
        let response: Response;
        try { response = await fetch(`${base}/audio/transcriptions`, { method: "POST", body: form, signal, headers: key ? { authorization: `Bearer ${key}` } : {} }); } catch { throw new Error(signal.aborted ? `${label} took too long.` : `${label} can't be reached. Try again in a moment.`); }
        // What it says itself may repeat the key, so it isn't passed on.
        if (!response.ok) throw new Error(response.status === 401 || response.status === 403 ? `${label} doesn't take the key in SPEECH_API_KEY.` : response.status === 404 ? `${label} doesn't know this address or the model in SPEECH_MODEL.` : response.status === 429 ? `${label} has had enough for now, or there is no credit left.` : `${label} couldn't do it (${response.status}).`);
        const said = await response.json().catch(() => null) as { text?: unknown } | null;
        if (typeof said?.text !== "string") throw new Error(`${label} gave no words back.`);
        return said.text;
      },
    };
  },
};
