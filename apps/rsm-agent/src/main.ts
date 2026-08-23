import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './AppModule';
import config from "./config/config";

async function bootstrap() {
  const app = await NestFactory.create(AppModule);
  const port = config.app.port
  await app.listen(port);
  console.log(`RSM Agent running on http://0.0.0.0:${port}`);
}

bootstrap().then(() => {
  console.log('Agent started successfully.');
});
