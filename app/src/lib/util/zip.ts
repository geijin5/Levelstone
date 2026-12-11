import { crc32, deflateRawSync } from "node:zlib";

export type ZipEntry = { name: string; data: Buffer; date?: Date };

/** DOS date and time, as zip headers keep them (local time, 2-second steps) */
function dos(d: Date) {
  const time = (d.getHours() << 11) | (d.getMinutes() << 5) | Math.floor(d.getSeconds() / 2);
  const date = ((Math.max(1980, d.getFullYear()) - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate();
  return { time, date };
}

const LIMIT = 0xffffffff;

/**
 * A zip file, streamed one entry at a time, so only one file's bytes are in memory at once.
 * Each entry is deflated unless that doesn't make it smaller (photos and PDFs usually). Names are
 * UTF-8 (bit 11). No zip64: past 4 GB in all it stops with an error rather than writing a broken file.
 */
export function zipStream(entries: AsyncIterable<ZipEntry>): ReadableStream<Uint8Array> {
  const central: Buffer[] = [];
  let offset = 0, count = 0;
  const it = entries[Symbol.asyncIterator]();
  return new ReadableStream<Uint8Array>({
    async pull(ctl) {
      const next = await it.next();
      if (!next.done) {
        const e = next.value;
        const name = Buffer.from(e.name.replace(/\\/g, "/"), "utf8");
        const deflated = deflateRawSync(e.data, { level: 6 });
        const stored = deflated.length >= e.data.length;
        const body = stored ? e.data : deflated;
        const crc = crc32(e.data) >>> 0;
        const { time, date } = dos(e.date ?? new Date());
        if (offset + body.length + 30 + name.length > LIMIT || count >= 0xffff) throw new Error("The export is larger than a zip file can hold");
        const head = Buffer.alloc(30);
        head.writeUInt32LE(0x04034b50, 0);
        head.writeUInt16LE(20, 4);
        head.writeUInt16LE(0x0800, 6);
        head.writeUInt16LE(stored ? 0 : 8, 8);
        head.writeUInt16LE(time, 10);
        head.writeUInt16LE(date, 12);
        head.writeUInt32LE(crc, 14);
        head.writeUInt32LE(body.length, 18);
        head.writeUInt32LE(e.data.length, 22);
        head.writeUInt16LE(name.length, 26);
        head.writeUInt16LE(0, 28);
        const dir = Buffer.alloc(46);
        dir.writeUInt32LE(0x02014b50, 0);
        dir.writeUInt16LE(20, 4);
        dir.writeUInt16LE(20, 6);
        dir.writeUInt16LE(0x0800, 8);
        dir.writeUInt16LE(stored ? 0 : 8, 10);
        dir.writeUInt16LE(time, 12);
        dir.writeUInt16LE(date, 14);
        dir.writeUInt32LE(crc, 16);
        dir.writeUInt32LE(body.length, 20);
        dir.writeUInt32LE(e.data.length, 24);
        dir.writeUInt16LE(name.length, 28);
        dir.writeUInt32LE(offset, 42);
        central.push(dir, name);
        offset += head.length + name.length + body.length;
        count++;
        ctl.enqueue(new Uint8Array(Buffer.concat([head, name, body])));
        return;
      }
      const cd = Buffer.concat(central);
      const end = Buffer.alloc(22);
      end.writeUInt32LE(0x06054b50, 0);
      end.writeUInt16LE(count, 8);
      end.writeUInt16LE(count, 10);
      end.writeUInt32LE(cd.length, 12);
      end.writeUInt32LE(offset, 16);
      ctl.enqueue(new Uint8Array(Buffer.concat([cd, end])));
      ctl.close();
    },
    async cancel() { await it.return?.(); },
  });
}
