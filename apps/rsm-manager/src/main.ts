import 'reflect-metadata';
import {NestFactory} from "@nestjs/core";
import {AppModule} from "./AppModule.js";
import {LoggingMiddleware} from "@rsm/shared-backend";
import config from "./config/config.js";
import bodyParser from "body-parser";
import {GatewayService} from "./service/GatewayService.js";
import {UserService} from "./service/UserService.js";

async function bootstrap() {
    const app = await NestFactory.create(AppModule, {
        bodyParser: false,
    });

    app.enableCors({
        allowedOrigins: ['*'],
    });

    app.use(LoggingMiddleware.create(app));

    //TODO: Replace AUTH
    app.use(async (req: any, res: any, next: () => any) => {
        req.userId = 1;
        req.curUser = await app.get(UserService).getRep().findOne({where: {id: req.userId}});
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
