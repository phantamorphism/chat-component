// Speaking and listening, without anything to look at. An ear turns what somebody says into words: the browser's own, or
// one that records and hands the recording to the server, if that has a service for it. The mouth reads something aloud.
import { LIMITS } from "../protocol";

/** What listens. */
export interface Ear {
  /** Where the sound goes, for whoever speaks. */
  where: string;
  /** What to say before the first time, when the sound leaves this device. */
  warns: string | null;
  /** Words come while somebody speaks. Otherwise they all come at the end. */
  live: boolean;
  /** `said` gets everything so far, each time there is more. `on` is called when the microphone is. */
  listen(heard: { said(words: string): void; on(): void }): Hearing;
}
/** Once. */
export interface Hearing {
  /** All that was said, when it's over: by itself, or after stop(). If it fails, the message is for people. */
  words: Promise<string>;
  stop(): void;
  /** Ends at once, and nothing more comes of it. */
  drop(): void;
}

// ---- The browser's own ----

interface Result { readonly isFinal: boolean; readonly 0: { readonly transcript: string } }
interface Recognition extends EventTarget {
  lang: string; continuous: boolean; interimResults: boolean; processLocally?: boolean;
  onstart: (() => void) | null; onend: (() => void) | null;
  onresult: ((e: { results: ArrayLike<Result> }) => void) | null; onerror: ((e: { error: string }) => void) | null;
  start(): void; stop(): void; abort(): void;
}
interface Ask { langs: string[]; processLocally: boolean; quality: string }
interface Recognizer { new (): Recognition; available?(ask: Ask): Promise<string>; install?(ask: Ask): Promise<boolean> }

const recognizer = (): Recognizer | undefined => { const all = globalThis as unknown as Record<string, Recognizer | undefined>; return all.SpeechRecognition ?? all.webkitSpeechRecognition; };
/** Whether this browser can do it by itself. Some say so and then can't, and that only shows when one tries. */
export const canHear = (): boolean => !!recognizer();
/** Whether it can record, for a service. Only pages on https or on this machine get a microphone. */
export const canRecord = (): boolean => !!navigator.mediaDevices?.getUserMedia && typeof MediaRecorder !== "undefined" && typeof AudioContext !== "undefined";

/** "en-ZA" too if only "en-US" is there for it: a pack for the same language hears better than nothing, and stays here. */
function near(language: string): string[] {
  try { const { language: l } = new Intl.Locale(language), { region } = new Intl.Locale(l).maximize(); return [...new Set([language, `${l}-${region}`])]; } catch { return [language]; }
}
/**
 * The browser's own ear. On this device where it can: then no sound leaves it. Some browsers have to get a language for
 * that first, once, and `getting` is called when they do. Gives back null if that took so long that nobody expects the
 * microphone to go on any more.
 */
export async function ownEar(language: string, getting: () => void): Promise<Ear | null> {
  const made = recognizer()!;
  let local: string | null = null;
  // Nothing is waited for where there is nothing to ask: some browsers only listen right after somebody pressed something.
  if (made.available && "processLocally" in made.prototype) for (const lang of near(language)) {
    const ask = { langs: [lang], processLocally: true, quality: "dictation" }, is = await made.available(ask).catch(() => "unavailable");
    if (is === "available") { local = lang; break; }
    if (is === "unavailable" || !made.install) continue;
    getting();
    if (await made.install(ask).catch(() => false)) return null;
  }
  return {
    where: local ? "What you say stays on this device." : "Your browser turns it into words, and may send the sound to its maker for that.",
    warns: local ? null : "Your browser turns what you say into words. It may send the sound to its maker for that, and this chat can't tell whether it does.",
    live: true,
    listen: (heard) => recognise(made, local ?? language, !!local, heard),
  };
}

const UNHEARD: Record<string, string> = {
  "not-allowed": "This page may not use the microphone. That can be changed in the settings of the browser, or of the app that shows this page.",
  "service-not-allowed": "Speaking isn't possible here. On a Mac, Dictation has to be on in the system's keyboard settings, and Speech Recognition allowed under Privacy & Security for whatever shows this page.",
  "audio-capture": "There is no microphone that works.",
  network: "This browser's speech service can't be reached. Some browsers don't have one.",
  "language-not-supported": "This browser can't turn your language into words.",
};
const TIGHT = "[\\p{Script=Han}\\p{Script=Hiragana}\\p{Script=Katakana}\\p{Script=Thai}\\p{Script=Lao}\\p{Script=Khmer}]";
const OPEN = new RegExp(`(${TIGHT}|[\\s([{“‘„«])$`, "u"), SHUT = new RegExp(`^(${TIGHT}|[\\s.,;:!?…)\\]}”’»])`, "u");
/** Two pieces of what was said, with a space between them where the language has one. */
export const joined = (a: string, b: string): string => (!a || !b || OPEN.test(a) || SHUT.test(b) ? a + b : `${a} ${b}`);

function recognise(made: Recognizer, lang: string, local: boolean, { said, on }: Parameters<Ear["listen"]>[0]): Hearing {
  /** From before the browser took a break. */
  let kept = "", now = "", over = false, stopping = false, late: ReturnType<typeof setTimeout> | undefined, going: Recognition | null = null;
  let resolve: (words: string) => void, reject: (e: Error) => void;
  const words = new Promise<string>((yes, no) => { resolve = yes; reject = no; });
  const finish = (problem?: string) => {
    if (over) return;
    over = true; clearTimeout(late);
    try { going?.abort(); } catch { /* it's over already */ }
    if (problem) reject(new Error(problem)); else resolve(joined(kept, now).trim());
  };
  const start = () => {
    const it = going = new made();
    let problem: string | undefined;
    it.lang = lang; it.interimResults = true;
    // On Android the browser says each phrase again and again when it goes on by itself, so there it's one at a time.
    it.continuous = !/Android/.test(navigator.userAgent);
    if (local) it.processLocally = true;
    it.onstart = () => { if (!over) on(); };
    it.onresult = ({ results }) => {
      if (over || it !== going) return;
      // Browsers don't agree on what is new and what is final, but the whole list is always all of it.
      now = Array.from(results).reduce((all, r) => joined(all, r[0].transcript), "").trimStart();
      said(joined(kept, now).trim());
    };
    it.onerror = ({ error }) => { if (error !== "no-speech" && error !== "aborted") problem = UNHEARD[error] ?? "This browser couldn't turn it into words."; };
    it.onend = () => {
      if (over || it !== going) return;
      if (problem) return finish(problem);
      // It ends by itself after a while. As long as something was said, somebody is still speaking, and else it stays off.
      if (stopping || !now) return finish();
      kept = joined(kept, now.trim()); now = "";
      try { start(); } catch { finish(); }
    };
    it.start();
  };
  try { start(); } catch { finish("This browser couldn't start to listen."); }
  return {
    words,
    stop() { if (over || stopping) return; stopping = true; late = setTimeout(finish, 2500); try { going!.stop(); } catch { finish(); } },
    drop: () => finish(),
  };
}

// ---- A service, through the server ----

/** `send` hands the recording to the server, and gives back the words. */
export function recordingEar(service: string, send: (wav: Blob, signal: AbortSignal) => Promise<string>): Ear {
  return {
    where: `The sound goes to ${service}. It isn't kept in this chat.`,
    warns: `What you say is recorded, and the recording goes to ${service}, which turns it into words. This chat doesn't keep it.`,
    live: false,
    listen: (heard) => record(send, heard),
  };
}
const RATE = 16_000;
function record(send: (wav: Blob, signal: AbortSignal) => Promise<string>, { on }: Parameters<Ear["listen"]>[0]): Hearing {
  const over = new AbortController(), { signal } = over;
  let stop = () => {};
  const stopped = new Promise<void>((resolve) => { stop = resolve; signal.addEventListener("abort", () => resolve()); });
  const run = async (): Promise<string> => {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true } }).catch((e: DOMException) => {
      throw new Error(UNHEARD[e.name === "NotFoundError" || e.name === "NotReadableError" ? "audio-capture" : "not-allowed"]);
    });
    const parts: Blob[] = [];
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      if (signal.aborted) return "";
      const recorder = new MediaRecorder(stream), ended = new Promise<void>((resolve) => { recorder.onstop = () => resolve(); });
      recorder.ondataavailable = ({ data }) => { if (data.size) parts.push(data); };
      recorder.start(1000);
      on();
      timer = setTimeout(stop, LIMITS.speech * 1000);
      await Promise.race([stopped, ended]); // it also ends when the microphone is pulled out
      if (recorder.state !== "inactive") recorder.stop();
      await ended;
    } finally { clearTimeout(timer); for (const track of stream.getTracks()) track.stop(); }
    if (signal.aborted) return "";
    const samples = await plain(new Blob(parts, { type: parts[0]?.type }));
    // Nothing but silence isn't worth sending, and some services hear words in it.
    if (samples.length < RATE / 5 || !samples.some((s) => Math.abs(s) > 0.01)) return "";
    const words = await send(wav(samples), signal);
    return signal.aborted ? "" : words;
  };
  return { words: run().catch((e) => { if (signal.aborted) return ""; throw e; }), stop: () => stop(), drop: () => over.abort() };
}
/** One channel at 16 kHz, which every service takes, whatever this browser records in. */
async function plain(recording: Blob): Promise<Float32Array> {
  const context = new AudioContext();
  try {
    const sound = await context.decodeAudioData(await recording.arrayBuffer());
    const room = new OfflineAudioContext(1, Math.max(1, Math.min(Math.ceil(sound.duration * RATE), LIMITS.speech * RATE)), RATE), from = room.createBufferSource();
    from.buffer = sound; from.connect(room.destination); from.start();
    return (await room.startRendering()).getChannelData(0);
  } catch { throw new Error("This browser couldn't read its own recording."); } finally { void context.close(); }
}
export function wav(samples: Float32Array): Blob {
  const data = new DataView(new ArrayBuffer(44 + samples.length * 2)), text = (at: number, t: string) => { for (let i = 0; i < t.length; i++) data.setUint8(at + i, t.charCodeAt(i)); };
  text(0, "RIFF"); data.setUint32(4, 36 + samples.length * 2, true); text(8, "WAVEfmt "); data.setUint32(16, 16, true);
  data.setUint16(20, 1, true); data.setUint16(22, 1, true); data.setUint32(24, RATE, true); data.setUint32(28, RATE * 2, true); data.setUint16(32, 2, true); data.setUint16(34, 16, true);
  text(36, "data"); data.setUint32(40, samples.length * 2, true);
  samples.forEach((s, i) => data.setInt16(44 + i * 2, Math.round(Math.max(-1, Math.min(1, s)) * 32767), true));
  return new Blob([data.buffer], { type: "audio/wav" });
}

// ---- Reading aloud ----

/** What an answer sounds like, block by block: its words, without code, which nobody wants to hear. */
export function aloud(el: Element): string[] {
  const all: string[] = [];
  const walk = (node: Element) => {
    if (node.matches(".code, pre, hr")) return;
    if (node.matches("ul, ol, blockquote, tbody, thead, table, .table, .ui-prose, .parts")) { for (const child of node.children) walk(child); return; }
    const text = node.matches("tr") ? [...node.children].map((c) => c.textContent?.trim()).filter(Boolean).join(", ") : own(node);
    if (text) all.push(text);
    for (const child of node.children) if (child.matches("ul, ol, blockquote")) walk(child);
  };
  /** A block's text without the lists in it, which come after it. */
  const own = (node: Element) => [...node.childNodes].filter((c) => !(c.nodeType === 1 && (c as Element).matches("ul, ol, blockquote, pre, .code"))).map((c) => c.textContent).join("").replace(/\s+/g, " ").trim();
  walk(el);
  return all;
}
/** Pieces of a sentence or a few. Browsers stop in the middle of long ones. */
export function pieces(blocks: string[], most = 220): string[] {
  const sentences = typeof Intl.Segmenter === "function" ? new Intl.Segmenter(undefined, { granularity: "sentence" }) : null;
  return blocks.flatMap((block) => {
    const all: string[] = [];
    for (let s of sentences ? Array.from(sentences.segment(block), (x) => x.segment) : [block]) {
      while (s.length > most) { const at = s.lastIndexOf(" ", most), cut = at > 0 ? at : most; all.push(s.slice(0, cut)); s = s.slice(cut); }
      if (all.length && all.at(-1)!.length + s.length <= most) all[all.length - 1] += s; else all.push(s);
    }
    return all.map((s) => s.trim()).filter(Boolean);
  });
}

/** Reads with a voice of this device. Voices that a browser gets from its maker would send the text there, so they aren't used. */
export class Mouth {
  /** What is being read. */
  private now: { done(): void; /** Kept, because some browsers forget what nobody holds on to, and then never say that it's over. */ all: SpeechSynthesisUtterance[] } | null = null;
  /** `changed`: there are voices now, or none any more. Gives back what ends it. */
  watch(changed: () => void): () => void {
    const { speechSynthesis: s } = globalThis;
    const anew = () => { this.found.clear(); changed(); };
    s?.addEventListener?.("voiceschanged", anew);
    return () => { s?.removeEventListener?.("voiceschanged", anew); this.stop(); };
  }
  /** The voice for a language, and null if this device has none. */
  voice(language: string): SpeechSynthesisVoice | null {
    const known = this.found.get(language) ?? this.look(language);
    if (known) this.found.set(language, known);
    return known;
  }
  private found = new Map<string, SpeechSynthesisVoice>();
  private look(language: string): SpeechSynthesisVoice | null {
    const same = (v: SpeechSynthesisVoice, l: string) => v.lang.replace("_", "-").toLowerCase().startsWith(l.toLowerCase()), base = language.split("-")[0]!;
    const all = (globalThis.speechSynthesis?.getVoices() ?? []).filter((v) => v.localService && same(v, base) && /^([-_]|$)/.test(v.lang.slice(base.length)));
    return all.find((v) => v.default && same(v, language)) ?? all.find((v) => same(v, language)) ?? all.find((v) => v.default) ?? all[0] ?? null;
  }
  /** `done` is called once, when it's over, however that happens. */
  read(blocks: string[], language: string, done: () => void): void {
    this.stop();
    const voice = this.voice(language), all = pieces(blocks), it = this.now = { done, all: [] as SpeechSynthesisUtterance[] };
    if (!voice || !all.length) { this.stop(); return; }
    all.forEach((text, i) => {
      const one = new SpeechSynthesisUtterance(text);
      one.voice = voice; one.lang = voice.lang;
      one.onerror = () => { if (this.now === it) this.stop(); };
      if (i === all.length - 1) one.onend = () => { if (this.now === it) { this.now = null; done(); } };
      it.all.push(one);
      speechSynthesis.speak(one);
    });
  }
  stop(): void {
    const it = this.now;
    if (!it) return;
    this.now = null;
    speechSynthesis.cancel();
    it.done();
  }
}
