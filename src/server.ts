import express from "express";
import { initDb } from "./db";
import { router, errorHandler } from "./routes";

const PORT = 3000;

async function main(): Promise<void> {
  await initDb();

  const app = express();
  app.use(express.json());
  app.use(express.static("public"));
  app.use("/api", router);
  app.use(errorHandler);

  app.listen(PORT, () => {
    console.log(`Serveur démarré sur http://localhost:${PORT}`);
  });
}

main();
