// Downloads the embedding model into MODEL_CACHE_DIR. Run at Docker build time so containers
// start without network access to Hugging Face.
import { warmUp } from "./embed.js";

warmUp().then(
  () => {
    console.log("embedding model ready");
    process.exit(0);
  },
  (err) => {
    console.error(err);
    process.exit(1);
  },
);
