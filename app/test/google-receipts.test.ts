import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { beforeEach, describe, expect, it } from "vitest";

// deploy/google/receipts.gs, run as written against stand-ins for Google's services.
const SOURCE = fs.readFileSync(path.join(__dirname, "..", "deploy", "google", "receipts.gs"), "utf8");
const ADDRESS = "you+b0123456789a@example.com";
type Msg = { id: string; to?: string; delivered?: string; draft?: boolean; trash?: boolean };
type Req = { url: string; payload: string; contentType: string; headers: Record<string, string> };

let props: Record<string, string>, threads: Msg[][], sent: Req[], answer: (r: Req) => { code: number; status?: string }, triggers: string[], released: number;

function run(fn: "setup" | "sendReceipts") {
  const message = (m: Msg) => ({
    getId: () => m.id, getTo: () => m.to ?? "", getCc: () => "", getBcc: () => "", getHeader: () => m.delivered ?? "", getSubject: () => m.id,
    isDraft: () => !!m.draft, isInTrash: () => !!m.trash, getRawContent: () => `Subject: ${m.id}\r\n\r\nhi`,
  });
  const store = {
    getProperty: (k: string) => props[k] ?? null, getProperties: () => ({ ...props }),
    setProperty: (k: string, v: string) => { props[k] = v; }, deleteProperty: (k: string) => { delete props[k]; },
  };
  vm.runInNewContext(`${SOURCE}\n${fn}();`, {
    console: { log: () => {} }, Date,
    LockService: { getScriptLock: () => ({ tryLock: () => true, releaseLock: () => { released++; } }) },
    PropertiesService: { getScriptProperties: () => store },
    GmailApp: { search: (q: string) => { expect(q).toContain(`to:"${ADDRESS}"`); return threads.map((t) => ({ getMessages: () => t.map(message) })); } },
    UrlFetchApp: { fetch: (url: string, o: Omit<Req, "url">) => { const r = { url, ...o }; sent.push(r); const a = answer(r); return { getResponseCode: () => a.code, getContentText: () => JSON.stringify({ status: a.status }) }; } },
    ScriptApp: {
      getProjectTriggers: () => triggers.map((t, i) => ({ getHandlerFunction: () => t, i })), deleteTrigger: (t: { i: number }) => { triggers.splice(t.i, 1); },
      newTrigger: (t: string) => ({ timeBased: () => ({ everyMinutes: () => ({ create: () => { triggers.push(t); } }) }) }),
    },
  });
}

beforeEach(() => {
  props = { INBOUND_EMAIL_SECRET: "s3" }; threads = []; sent = []; triggers = []; released = 0;
  answer = () => ({ code: 200, status: "saved" });
});

describe("the Google receipts script", () => {
  it("sends only mail for the bills address, once", () => {
    threads = [[{ id: "original", to: "you@example.com" }, { id: "forward", to: `Receipts <${ADDRESS.toUpperCase()}>` }, { id: "draft", to: ADDRESS, draft: true }, { id: "binned", to: ADDRESS, trash: true }], [{ id: "auto", to: "x@y.test", delivered: ADDRESS }]];
    run("sendReceipts");
    run("sendReceipts");
    expect(sent.map((r) => r.payload.split("\r\n")[0])).toEqual(["Subject: forward", "Subject: auto"]);
    expect(sent[0]).toMatchObject({ url: "https://books.example.com/api/webhooks/inbound-email", contentType: "message/rfc822", headers: { "X-Inbound-Secret": "s3", "X-Envelope-To": ADDRESS } });
  });

  it("carries on past one that fails, reports it, and tries it again", () => {
    threads = [[{ id: "a", to: ADDRESS }], [{ id: "b", to: ADDRESS }]];
    answer = (r) => (r.payload.includes("Subject: a") ? { code: 502 } : { code: 200, status: "saved" });
    expect(() => run("sendReceipts")).toThrow(/"a": Levelstone answered 502/);
    expect(props).toHaveProperty("sent:b");
    answer = () => ({ code: 200, status: "duplicate" });
    run("sendReceipts");
    expect(sent.map((r) => r.payload.split("\r\n")[0].slice(-1))).toEqual(["a", "b", "a"]);
    expect(props).toHaveProperty("sent:a");
    expect(released).toBe(2);
  });

  it("says what's wrong with the secret, the address or the daily limit, and sends those emails later", () => {
    threads = [[{ id: "a", to: ADDRESS }, { id: "b", to: ADDRESS }]];
    answer = () => ({ code: 401 });
    expect(() => run("setup")).toThrow(/didn't accept the secret/);
    expect(triggers).toEqual([]);
    answer = () => ({ code: 200, status: "unknown_address" });
    expect(() => run("sendReceipts")).toThrow(/doesn't know this bills address/);
    answer = () => ({ code: 200, status: "over_cap" });
    expect(() => run("sendReceipts")).toThrow(/tomorrow/);
    expect(sent).toHaveLength(3);
    props = {};
    expect(() => run("sendReceipts")).toThrow(/Add INBOUND_EMAIL_SECRET/);
  });

  it("setup leaves one timer however often it's run, and old notes are cleared out", () => {
    props["sent:old"] = String(Date.now() - 31 * 24 * 3600_000);
    props["sent:new"] = String(Date.now());
    run("setup"); run("setup");
    expect(triggers).toEqual(["sendReceipts"]);
    expect(Object.keys(props).sort()).toEqual(["INBOUND_EMAIL_SECRET", "sent:new"]);
  });
});
