import { BadRequestException, Inject, Injectable } from '@nestjs/common';
import { randomBytes } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';
import { CHAT_IMAGE_MAX_BYTES, CHAT_IMAGE_MAX_SIDE } from '@betpro/shared';
import { APP_CONFIG, type AppConfig } from '../config';

const ID_RE = /^[a-f0-9]{32}$/;

/**
 * Chat pictures: every upload is decoded and re-encoded as WebP. This rejects anything that
 * isn't really a JPEG/PNG/WebP picture, strips metadata (GPS location, camera details) and
 * caps the size. Files are named by a random id, never by anything the user sent.
 */
@Injectable()
export class ChatImages {
  private readonly dir: string;

  constructor(@Inject(APP_CONFIG) config: AppConfig) {
    this.dir = path.resolve(config.CHAT_UPLOAD_DIR);
  }

  async process(input: Buffer): Promise<{ id: string; data: Buffer; width: number; height: number }> {
    if (!Buffer.isBuffer(input) || input.length === 0) throw new BadRequestException({ message: 'Choose a picture to send', reason: 'no_image' });
    if (input.length > CHAT_IMAGE_MAX_BYTES) throw new BadRequestException({ message: 'That picture is too large (5 MB maximum)', reason: 'image_too_large' });
    let format: string | undefined;
    try {
      format = (await sharp(input, { limitInputPixels: 40_000_000 }).metadata()).format;
    } catch {
      format = undefined;
    }
    if (!format || !['jpeg', 'png', 'webp'].includes(format)) {
      throw new BadRequestException({ message: 'Send a JPG, PNG or WebP picture', reason: 'bad_image' });
    }
    const { data, info } = await sharp(input, { limitInputPixels: 40_000_000, animated: false })
      .rotate() // apply the phone's orientation before the metadata is dropped
      .resize({ width: CHAT_IMAGE_MAX_SIDE, height: CHAT_IMAGE_MAX_SIDE, fit: 'inside', withoutEnlargement: true })
      .webp({ quality: 82 })
      .toBuffer({ resolveWithObject: true });
    const id = randomBytes(16).toString('hex');
    await mkdir(this.dir, { recursive: true });
    await writeFile(path.join(this.dir, `${id}.webp`), data, { flag: 'wx' });
    return { id, data, width: info.width, height: info.height };
  }

  async read(id: string): Promise<Buffer | null> {
    if (!ID_RE.test(id)) return null;
    try {
      return await readFile(path.join(this.dir, `${id}.webp`));
    } catch {
      return null;
    }
  }
}
