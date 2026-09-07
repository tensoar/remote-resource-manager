import {Module} from "@nestjs/common";
import {OrmModule} from "./OrmModule.js";

@Module({
    imports: [OrmModule]
})
export class WebModule {}