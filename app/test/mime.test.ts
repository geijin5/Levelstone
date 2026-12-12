import { describe, expect, it } from "vitest";
import { decodeWords, htmlToText, parseAddress, parseMail, parseParams } from "@/lib/email/mime";
import { fromRawEmail } from "@/lib/services/inbox";

// Raw emails, as the Cloudflare script hands them over.
const eml = (...lines: string[]) => Buffer.from(lines.join("\r\n"), "latin1");
const PDF = Buffer.from("%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n");

describe("raw email", () => {
  it("reads a forwarded receipt: words, HTML twin, logo and PDF", () => {
    const m = parseMail(eml(
      'From: "Dylan, H." <Me@Shop.test>', "To: b1@in.example.test", "Subject: =?UTF-8?B?RndkOiBSZWNlaXB0IOKA?=", " =?UTF-8?B?kyBBY2U=?=", "Message-ID: <a@b>",
      'Content-Type: multipart/mixed; boundary="out"', "", "ignored preamble", "--out", 'Content-Type: multipart/related; boundary="out2"', "",
      "--out2", "Content-Type: multipart/alternative; boundary=alt", "", "--alt", "Content-Type: text/plain; charset=iso-8859-1", "Content-Transfer-Encoding: quoted-printable", "",
      "Caf=E9 supplies, a long line that =", "wraps. Total: $86.40", "--alt", "Content-Type: text/html", "", "<p>Total: $86.40</p>", "--alt--", "",
      "--out2", "Content-Type: image/png; name=logo.png", "Content-ID: <logo>", "Content-Disposition: inline", "Content-Transfer-Encoding: base64", "", "iVBORw0KGgo=", "--out2--", "",
      "--out", "Content-Type: application/pdf", "Content-Disposition: attachment;", " filename=\"receipt.pdf\"", "Content-Transfer-Encoding: base64", "", PDF.toString("base64"), "--out--", "epilogue",
    ));
    expect(m).toMatchObject({ from: { name: "Dylan, H.", email: "me@shop.test" }, subject: "Fwd: Receipt – Ace", messageId: "<a@b>", text: expect.stringContaining("Café supplies, a long line that wraps. Total: $86.40") });
    expect(m.files.map((f) => f.name)).toEqual(["receipt.pdf", "logo.png"]); // real files before logos
    expect(m.files[0].bytes.equals(PDF)).toBe(true);
  });

  it("reads a receipt that is only HTML, and bare line feeds", () => {
    const m = parseMail(Buffer.from("From: a@b.test\nSubject: Hi\nContent-Type: text/html; charset=utf-8\n\n<style>p{}</style><p>Thanks&nbsp;&amp; bye</p><table><tr><td>Total</td><td>$12.00</td></tr></table>"));
    expect(m.text).toBe("Thanks & bye\nTotal $12.00");
  });

  it("opens an email forwarded as an attachment", () => {
    const m = parseMail(eml("From: me@x.test", "Content-Type: multipart/mixed; boundary=o", "", "--o", "Content-Type: message/rfc822", "", "Subject: Order 5", "Content-Type: multipart/mixed; boundary=o-in", "",
      "--o-in", "", "Total: $9.99", "--o-in", "Content-Type: application/pdf; name=in.pdf", "Content-Transfer-Encoding: base64", "", PDF.toString("base64"), "--o-in--", "--o--"));
    expect(m.text).toContain("Order 5");
    expect(m.text).toContain("Total: $9.99");
    expect(m.files.map((f) => f.name)).toEqual(["in.pdf"]);
    expect(m.files[0].bytes.equals(PDF)).toBe(true);
  });

  it("reads split and encoded file names, words and addresses", () => {
    expect(parseParams(`attachment; filename*=UTF-8''Re%C3%A7u%20mai.pdf`).params.filename).toBe("Reçu mai.pdf");
    expect(parseParams(`attachment; filename*1="two.pdf"; filename*0="one "`).params.filename).toBe("one two.pdf");
    expect(parseParams(`text/plain; name="a;b\\"c.txt"; charset=x`).params).toEqual({ name: 'a;b"c.txt', charset: "x" });
    expect(decodeWords("=?iso-8859-1?Q?Caf=E9_bill?= ok")).toBe("Café bill ok");
    expect(parseAddress("Plain@X.test")).toEqual({ name: null, email: "plain@x.test" });
    expect(parseAddress("=?utf-8?q?Ren=C3=A9e?= <r@x.test>")).toEqual({ name: "Renée", email: "r@x.test" });
  });

  it("never throws on broken mail, and gives mail without an id a steady one", () => {
    for (const raw of ["", "\r\n", "no headers at all", "Content-Type: multipart/mixed; boundary=x\r\n\r\n--x", "Content-Type: multipart/mixed\r\n\r\nhi", "Content-Type: text/plain; charset=nope\r\n\r\nhi", "Content-Type: multipart/mixed; boundary=x\r\n\r\n--x\r\nContent-Type: application/pdf; name=a.pdf\r\nContent-Transfer-Encoding: base64\r\n\r\n%%%cut"]) {
      expect(() => parseMail(Buffer.from(raw))).not.toThrow();
    }
    const a = fromRawEmail(Buffer.from("Subject: x\r\n\r\nhi"), " B1@In.Example.Test ");
    expect(a.to).toEqual(["b1@in.example.test"]);
    expect(a.messageId).toMatch(/^sha256:[0-9a-f]{64}$/);
    expect(fromRawEmail(Buffer.from("Subject: x\r\n\r\nhi"), "b1@in.example.test").messageId).toBe(a.messageId);
  });

  it("stays quick on mail built to be slow", () => {
    const t = Date.now();
    const n = 2_000_000;
    htmlToText("<".repeat(n)); htmlToText("<!--".repeat(n / 4)); htmlToText("<style".repeat(n / 6)); htmlToText("&".repeat(n));
    parseMail(Buffer.from(`Content-Transfer-Encoding: quoted-printable\r\n\r\n${" ".repeat(n)}x`));
    parseMail(Buffer.from(`Content-Type: a${';a="'.repeat(60_000)}\r\nSubject: ${"=?a?q?".repeat(40_000)}\r\nFrom: ${"<".repeat(200_000)}\r\n\r\nx`));
    parseMail(Buffer.from(`Content-Type: multipart/mixed; boundary=x\r\n\r\n${"--x\r\nContent-Type: multipart/mixed; boundary=x\r\n\r\n".repeat(40_000)}`));
    expect(Date.now() - t).toBeLessThan(5000);
  });
});
