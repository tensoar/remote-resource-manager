import { Module } from "@nestjs/common";
import {WebModule} from "./module/WebModule";

@Module({
    imports: [WebModule],
    controllers: [],
    providers: []
})
export class AppModule {}
