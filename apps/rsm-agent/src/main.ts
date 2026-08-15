import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './AppModule.js';

async function bootstrap() {
  const app = await NestFactory.create(AppModule);
  await app.listen(56001);
  console.log('RSM Agent running on http://localhost:56001');
}
bootstrap();