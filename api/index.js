import { waitUntil } from '@vercel/functions';
import { handleApi } from '../server/api.mjs';
import { createStorage } from '../server/storage.mjs';

const bucket = createStorage();

export default {
  fetch(request) {
    return handleApi(request, {
      OPENAI_API_KEY: process.env.OPENAI_API_KEY,
      INVITE_CODE: process.env.INVITE_CODE,
      ADMIN_INVITE_CODE: process.env.ADMIN_INVITE_CODE,
      ADMIN_INITIAL_PASSWORD: process.env.ADMIN_INITIAL_PASSWORD,
      ADMIN_USERNAME: process.env.ADMIN_USERNAME,
      SESSION_SECRET: process.env.SESSION_SECRET,
      BUCKET: bucket,
      waitUntil,
    });
  },
};
