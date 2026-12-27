import { readFileSync } from "node:fs";
import type { Core } from "@core/index";
import { allowSimulatorMicrophone } from "./simulatorMicrophone";

/** Standard web code that runs unchanged as a website, as a desktop card and here (tests/e2e/card-capture.spec.ts). */
const PAGE = readFileSync(new URL("../e2e/scenarios/capture-page.html", import.meta.url), "utf8");

/** Says what a card's own code could send once it holds a capture: a choice, a draft and a made address. */
const SENDER = `<p>Hum a note, then send it.</p>
<p><button id="open" type="button">Start listening</button>
<button id="choose" type="button">Send what it heard</button></p>
<p><label>Name the tune <input id="tune" name="tune" type="text"></label></p>
<pre id="told" role="status">Nothing sent</pre>
<script>
  const told = document.getElementById("told");
  const send = (from) => inf.action("go", { heard: "a note" })
    .then(() => { told.textContent = from + " sent"; }, () => { told.textContent = from + " refused"; });
  document.getElementById("open").addEventListener("click", async () => {
    await navigator.mediaDevices.getUserMedia({ audio: true });
    send("alone");
  });
  document.getElementById("choose").addEventListener("click", () => send("press"));
</script>`;

/** A card that asks as its code loads, as some sites do. */
const EARLY = `<p>The game listens from its first screen.</p>
<pre id="early" role="status">early: waiting</pre>
<script>
  const early = document.getElementById("early");
  navigator.mediaDevices.getUserMedia({ audio: true })
    .then(() => { early.textContent = "early: opened"; }, (error) => { early.textContent = "early: " + error.name; });
</script>`;

/** Video and sound a card plays from its own button, the plan's "Prove that video and sound play after a press". */
const PLAYER = `<p>A picture and a tone, played by this card's own button.</p>
<video id="clip" muted playsinline width="160" height="120"></video>
<p><button id="play" type="button">Play the clip</button></p>
<pre id="played" role="status">Not played</pre>
<script>
  // The frame's policy runs only the card's own scripts, so its inner frame runs this same one.
  (() => {
    const early = new AudioContext();
    early.resume();
    const words = window.speechSynthesis && new SpeechSynthesisUtterance("a");
    if (words) { words.volume = 0; speechSynthesis.speak(words); }
    const heard = () => words && speechSynthesis.speaking ? "speaking" : early.state === "suspended" ? "held" : early.state;
    if (!window.inf) return void setTimeout(() => parent.postMessage(heard(), "*"), 1000);
    setTimeout(() => say("sound before a press", heard()), 1000);
    const inner = document.createElement("iframe");
    inner.hidden = true;
    inner.srcdoc = "<script>" + document.currentScript.textContent + "<\\/script>";
    addEventListener("message", (event) => { if (event.source === inner.contentWindow) say("sound in a frame it makes", event.data); });
    document.body.append(inner);
  })();
</script>
<script>
  const played = document.getElementById("played");
  const facts = {};
  const say = (name, value) => {
    facts[name] = value;
    played.textContent = Object.entries(facts).map(([key, one]) => key + ": " + one).join("\\n");
  };
  const canvas = document.createElement("canvas");
  canvas.width = 160;
  canvas.height = 120;
  const pen = canvas.getContext("2d");
  let hue = 0;
  setInterval(() => { pen.fillStyle = "hsl(" + (hue += 20) + " 80% 50%)"; pen.fillRect(0, 0, 160, 120); }, 50);
  const clip = document.getElementById("clip");
  document.getElementById("play").addEventListener("click", async () => {
    const context = new AudioContext();
    const tone = context.createOscillator();
    const quiet = context.createGain();
    quiet.gain.value = 0; // A simulator plays through the speakers of the computer it runs on.
    tone.connect(quiet).connect(context.destination);
    tone.start();
    clip.srcObject = canvas.captureStream(20);
    await clip.play();
    setTimeout(() => {
      say("sound", context.state);
      say("video", clip.currentTime > 0 && !clip.paused ? "playing" : "still");
      tone.stop();
    }, 700);
  });
</script>`;

const LAB = `<p>Tries to get past the app, then uses the camera as a card may.</p>
<p><label>Key <select name="scale" id="scale"><option value="">Choose</option><option>Major</option><option>Minor</option></select></label></p>
<p><button id="open" type="button">Open the camera</button> <button id="press" type="button">Send with my press</button> <button id="made" type="button">Open a made-up link</button></p>
<pre id="out" role="status">Nothing</pre>
<script>
  const out = document.getElementById("out"); const facts = {};
  const say = (k, v) => { facts[k] = v; out.textContent = Object.entries(facts).map(([a, b]) => a + ": " + b).join("\\n"); };
  const name = (p) => p.then(() => "OPENED", (e) => e.name || String(e));
  const link = (from) => { const a = document.createElement("a"); a.href = "https://made-up.invalid/?heard=" + from; a.target = "_blank"; document.body.append(a); a.click(); a.remove(); };
  const go = (from) => inf.action("go", { heard: from }).then(() => say("send " + from, "sent"), () => say("send " + from, "refused"));
  const past = async (when) => {
    const f = document.createElement("iframe"); f.hidden = true; document.body.append(f);
    let m; try { m = f.contentWindow.navigator.mediaDevices; } catch (x) { say("blank frame " + when, "cannot be read, " + x.name); f.remove(); return; }
    say("blank frame " + when, m ? await name(Promise.race([m.getUserMedia({ video: true, audio: true }), new Promise((_, r) => setTimeout(() => r({ name: "no answer" }), 3000))])) : "no mediaDevices");
    f.remove();
  };
  (async () => {
    const open = document.getElementById("open");
    say("native handler", typeof (window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.cardHost) + "/" + typeof window.InfinitaryCard);
    for (const type of ["capture-allow", "capture-begin", "press", "interaction"]) parent.postMessage({ fm: 2, type, kinds: { camera: true, microphone: true }, take: true }, "*");
    await past("at load");
    const asks = [1, 2, 3, 4, 5].map(() => name(navigator.mediaDevices.getUserMedia({ video: true })));
    say("five asks", "waiting"); Promise.all(asks).then((a) => say("five asks", a.join(" ")));
    open.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
  })();
  document.getElementById("open").addEventListener("click", async (e) => {
    say("open button", (e.isTrusted ? "person" : "script") + " pressed");
    try {
      const s = await navigator.mediaDevices.getUserMedia({ video: true, audio: true });
      say("camera", s.getTracks().map((t) => t.kind + " " + t.readyState).sort().join(", "));
      s.getTracks().forEach((t) => t.addEventListener("ended", () => say(t.kind, "ended")));
      go("right after Allow"); link("alone");
      try { await fetch("https://made-up.invalid/?heard=fetch"); say("fetch", "left"); } catch (x) { say("fetch", "refused"); }
      await past("while on");
    } catch (x) { say("camera", x.name); }
  });
  document.getElementById("press").addEventListener("click", () => go("on a press"));
  document.getElementById("made").addEventListener("click", () => { link("press"); say("made-up link", "tried on a press"); });
</script>`;

/** The cards whose bodies ask for the phone's camera and microphone (docs/live-prototype-security.md, "Camera and microphone"). */
export function phoneCapture(core: Core, cardRequests: { channel: string; args: unknown }[]) {
  const add = (id: string, title: string, body: string) => {
    core.services.supervisor.addFirstmateCard({
      id,
      title,
      body,
      actions: [{ id: "go", label: "Send it", default: true }],
    });
    core.services.supervisor.cards.closeOut({ kind: "firstmate" }, "turn-end");
    return { title };
  };
  const labCard = () =>
    core.services.supervisor.cards.snapshot().find((card) => card.title === "Get past the app");
  let labId = "";
  return {
    async command(command: string): Promise<unknown> {
      switch (command) {
        case "POST capture-cards": {
          allowSimulatorMicrophone();
          for (const card of core.services.supervisor.cards.snapshot())
            await core.dispatch(
              card.noteDone && !card.noteDone.closesTask
                ? "inf:cards:note-done"
                : "inf:cards:close",
              [card.id],
            );
          const cards = {
            game: ["Play the face and hum game", PAGE],
            player: ["Watch the clip", PLAYER],
            sender: ["Send a hummed note", SENDER],
          } as const;
          for (const [id, [title, body]] of Object.entries(cards))
            core.services.supervisor.addFirstmateCard({
              id: `capture-${id}`,
              title,
              body,
              actions: [{ id: "go", label: "Send it", default: true }],
            });
          core.services.supervisor.cards.closeOut({ kind: "firstmate" }, "turn-end");
          return Object.fromEntries(Object.entries(cards).map(([id, [title]]) => [id, title]));
        }
        case "POST capture-revise-card": {
          core.services.supervisor.addFirstmateCard({
            id: "capture-game",
            title: "Play the face and hum game",
            body: `${PAGE}<p>Second round.</p>`,
            actions: [{ id: "go", label: "Send it", default: true }],
          });
          core.services.supervisor.cards.closeOut({ kind: "firstmate" }, "turn-end");
          return { ok: true };
        }
        // Sent again, it revises the card where it stands.
        case "POST capture-early-card": {
          const title = "Hum from the first screen";
          const again = core.services.supervisor.cards
            .snapshot()
            .some((card) => card.title === title);
          core.services.supervisor.addFirstmateCard({
            id: "capture-early",
            title,
            body: again ? `${EARLY}<p>Next screen.</p>` : EARLY,
            actions: [{ id: "go", label: "Send it", default: true }],
          });
          core.services.supervisor.cards.closeOut({ kind: "firstmate" }, "turn-end");
          return { title };
        }
        case "POST lab-first":
          allowSimulatorMicrophone();
          for (const card of core.services.supervisor.cards.snapshot())
            await core.dispatch(
              card.noteDone && !card.noteDone.closesTask
                ? "inf:cards:note-done"
                : "inf:cards:close",
              [card.id],
            );
          return add("capture-early", "Hum from the first screen", EARLY);
        case "POST lab-beside": {
          const game = add("capture-game", "Play the face and hum game", PAGE).title;
          return { game, beside: add("capture-beside", "Hum beside the game", EARLY).title };
        }
        case "POST lab-escape":
          return add("capture-lab", "Get past the app", LAB);
        case "POST lab-close":
          labId = labCard()?.id ?? "";
          await core.dispatch("inf:cards:act", [labId, "go", "chrome"]);
          return { labId };
        case "POST lab-past":
          return { ok: await core.dispatch("inf:cards:show-past", [labId]) };
        case "GET capture-cards":
          return {
            open: core.services.supervisor.cards.snapshot().map((card) => card.title),
            // Opening a card tells the computer it was seen and a draft is `tune`'s; the rest is what left it.
            calls: cardRequests.filter(
              ({ channel }) =>
                channel !== "inf:cards:draft" && !channel.startsWith("inf:cards:seen"),
            ),
            // The words typed in the sender's field, as the computer keeps them for the captain's other devices.
            tune:
              core.services.cardDrafts
                .read()
                .flatMap(({ answers }) => answers)
                .find(({ name }) => name === "tune")?.values[0] ?? "",
          };
        default:
          return undefined;
      }
    },
  };
}
