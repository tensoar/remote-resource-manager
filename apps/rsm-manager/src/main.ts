import 'reflect-metadata';
import {NestFactory} from "@nestjs/core";
import {AppModule} from "./AppModule.js";
import {LoggingMiddleware} from "@rsm/shared-web";
import config from "./config/config.js";

async function bootstrap() {
    const app = await NestFactory.create(AppModule);

    app.use(LoggingMiddleware.create(app))

    const port = config.app.port
    await app.listen(port);
    console.log(`RSM Manager running on http://0.0.0.0:${port}`);
}

bootstrap().then(() => {
    console.log('RSM Manager started successfully.');
});
