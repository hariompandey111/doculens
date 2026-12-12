import { createApp } from "./app.js";
import { config } from "./config.js";
import { sql } from "./db/client.js";
import { logger } from "./lib/logger.js";
import { assertEncryptionReady } from "./lib/secret-box.js";

assertEncryptionReady();

// Express 5 passes listen errors (such as the port being taken) to this callback.
const server = createApp().listen(config.PORT, (err?: Error) => {
  if (err) {
    logger.fatal({ err }, "api could not start");
    process.exit(1);
  }
  logger.info({ port: config.PORT }, "api listening");
});

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.on(signal, () => {
    logger.info({ signal }, "api shutting down");
    server.close(() => void sql.end({ timeout: 5 }).then(() => process.exit(0)));
    // Streaming responses can keep connections open; do not wait for them forever.
    setTimeout(() => process.exit(0), 8_000).unref();
  });
}
