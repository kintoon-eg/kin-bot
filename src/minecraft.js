// A Minecraft Bedrock addon, built as a real pack rather than generated prose.
//
// Bedrock packs are JSON plus a zip, which is why this is possible at all. The
// scope is deliberately one thing: a single custom item, in a behaviour pack and
// a matching resource pack with its own texture, packaged as a .mcaddon. That is
// the piece that is small enough to be correct. It is not a general addon
// generator, and it does not touch blocks, mobs or scripting.

import { createHash } from 'node:crypto';
import { deflateSync } from 'node:zlib';
import { makeZip } from './zip.js';

// Deterministic UUIDs: the same item name always produces the same pack, so
// importing a new build updates the pack instead of piling up duplicates.
function uuidFor(seed) {
  const hex = createHash('sha1').update(seed).digest('hex');
  const variant = ((parseInt(hex[16], 16) & 0x3) | 0x8).toString(16);
  return [
    hex.slice(0, 8),
    hex.slice(8, 12),
    `4${hex.slice(13, 16)}`,
    `${variant}${hex.slice(17, 20)}`,
    hex.slice(20, 32),
  ].join('-');
}

function chunk(type, data) {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length, 0);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32Of(body), 0);
  return Buffer.concat([length, body, crc]);
}

// Small CRC32 for PNG chunks, kept local so this file has no other dependency.
function crc32Of(buffer) {
  let crc = -1;
  for (let i = 0; i < buffer.length; i += 1) {
    crc ^= buffer[i];
    for (let k = 0; k < 8; k += 1) crc = crc & 1 ? 0xedb88320 ^ (crc >>> 1) : crc >>> 1;
  }
  return (crc ^ -1) >>> 0;
}

// A 16x16 blade: dark handle, bright edge, transparent elsewhere. Hand-made
// pixels rather than a generated image, so the texture is always valid.
export function bladeTexture() {
  const size = 16;
  const pixels = Buffer.alloc(size * (size * 4 + 1));
  const set = (x, y, [r, g, b, a]) => {
    const row = y * (size * 4 + 1);
    const at = row + 1 + x * 4;
    pixels[at] = r;
    pixels[at + 1] = g;
    pixels[at + 2] = b;
    pixels[at + 3] = a;
  };
  for (let y = 0; y < size; y += 1) pixels[y * (size * 4 + 1)] = 0; // filter byte
  const steel = [200, 208, 220, 255];
  const edge = [245, 248, 255, 255];
  const grip = [92, 64, 40, 255];
  const guard = [212, 175, 55, 255];
  for (let i = 0; i < 11; i += 1) {
    set(3 + i, 12 - i, steel);
    set(4 + i, 12 - i, edge);
  }
  for (let i = 0; i < 3; i += 1) set(2 + i, 13 - i, guard);
  for (let i = 0; i < 3; i += 1) set(1, 14 - i, grip);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(pixels, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

const slug = (value) =>
  String(value || 'kin_blade')
    .toLowerCase()
    .replace(/[^a-z0-9_]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 24) || 'kin_blade';

export function buildBladeAddon({ name = 'KIN TON Blade', damage = 9, durability = 500 } = {}) {
  const id = slug(name);
  const identifier = `kinton:${id}`;
  const bpManifest = {
    format_version: 2,
    header: {
      name,
      description: 'KIN TON addon: one custom sword.',
      uuid: uuidFor(`bp:${identifier}`),
      version: [1, 0, 0],
      min_engine_version: [1, 20, 50],
    },
    modules: [{ type: 'data', uuid: uuidFor(`bp-mod:${identifier}`), version: [1, 0, 0] }],
  };
  const item = {
    format_version: '1.20.50',
    'minecraft:item': {
      description: {
        identifier,
        menu_category: { category: 'equipment', group: 'itemGroup.name.sword' },
      },
      components: {
        'minecraft:icon': { texture: id },
        'minecraft:display_name': { value: name },
        'minecraft:max_stack_size': 1,
        'minecraft:hand_equipped': true,
        'minecraft:durability': { max_durability: durability },
        'minecraft:damage': damage,
      },
    },
  };
  const rpManifest = {
    format_version: 2,
    header: {
      name: `${name} textures`,
      description: 'KIN TON addon textures.',
      uuid: uuidFor(`rp:${identifier}`),
      version: [1, 0, 0],
      min_engine_version: [1, 20, 50],
    },
    modules: [{ type: 'resources', uuid: uuidFor(`rp-mod:${identifier}`), version: [1, 0, 0] }],
  };
  const itemTexture = {
    resource_pack_name: 'kin_ton',
    texture_name: 'atlas.items',
    texture_data: { [id]: { textures: `textures/items/${id}` } },
  };

  const files = [
    { name: 'KIN_TON_BP/manifest.json', data: JSON.stringify(bpManifest, null, 2) },
    { name: `KIN_TON_BP/items/${id}.json`, data: JSON.stringify(item, null, 2) },
    { name: 'KIN_TON_RP/manifest.json', data: JSON.stringify(rpManifest, null, 2) },
    { name: 'KIN_TON_RP/textures/item_texture.json', data: JSON.stringify(itemTexture, null, 2) },
    { name: `KIN_TON_RP/textures/items/${id}.png`, data: bladeTexture() },
    { name: 'KIN_TON_RP/texts/en_US.lang', data: `item.${identifier}.name=${name}\n` },
  ];
  return { buffer: makeZip(files), fileName: `${id}.mcaddon`, identifier, files };
}
