import 'reflect-metadata';
import {NestFactory} from "@nestjs/core";
import {AppModule} from "./AppModule.js";
import {LoggingMiddleware} from "@rsm/shared-backend";
import config from "./config/config.js";
import bodyParser from "body-parser";
import {GatewayService} from "./service/GatewayService.js";

async function bootstrap() {
    const app = await NestFactory.create(AppModule, {
        bodyParser: false
    });

    app.use(LoggingMiddleware.create(app));

    //TODO: Replace AUTH
    app.use((req: any, res: any, next: () => any) => {
        req.userId = 1;
        next();
    })

    app.use('/agent', app.get(GatewayService).createMiddleware());

    app.use(bodyParser.json({limit: "10GB"}));
    app.use(bodyParser.urlencoded({ extended: true, limit: '10mb' }));

    const port = config.app.port
    await app.listen(port);
    console.log(`RSM Manager running on http://0.0.0.0:${port}`);
}

bootstrap().then(() => {
    console.log('RSM Manager started successfully.');
});
