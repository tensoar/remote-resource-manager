import {Module} from "@nestjs/common";
import {WebModule} from "./module/WebModule.js";

@Module({
    imports: [WebModule]
})
export class AppModule {}