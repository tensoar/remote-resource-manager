import {
    BadRequestException,
    Body,
    Controller,
    Get,
    Inject,
    Post,
    Query,
    Res,
    UploadedFile,
    UseInterceptors,
} from "@nestjs/common";
import {FileInterceptor} from "@nestjs/platform-express";
import type {Response} from "express";
import fs from "node:fs";
import path from "node:path";
import {R} from "@rsm/shared-all";
import {FileService} from "../service/FileService.js";

@Controller('api/file')
export class FileController {
    constructor(@Inject(FileService) private readonly fileService: FileService) {
    }

    @Get('list')
    async list(@Query('path') aliasPath: string) {
        try {
            return R.ok(await this.fileService.listDirectory(aliasPath || '/'));
        } catch (e: any) {
            return R.fail(e?.message || 'list failed');
        }
    }

    @Get('read')
    async read(@Query('path') aliasPath: string) {
        try {
            if (!aliasPath) throw new Error('path required');
            return R.ok(await this.fileService.readFile(aliasPath));
        } catch (e: any) {
            return R.fail(e?.message || 'read failed');
        }
    }

    @Post('operate')
    async operate(@Body() body: {op: 'delete' | 'move' | 'copy' | 'mkdir'; source: string; target?: string}) {
        try {
            if (!body?.op || !body?.source) throw new Error('op and source required');
            return R.ok(await this.fileService.operate(body.op, body.source, body.target));
        } catch (e: any) {
            return R.fail(e?.message || 'operate failed');
        }
    }

    @Get('download')
    async download(@Query('path') aliasPath: string, @Res() res: Response) {
        try {
            if (!aliasPath) throw new BadRequestException('path required');
            const {realPath, name} = await this.fileService.getFilePathForDownload(aliasPath);
            res.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(name)}`);
            res.setHeader('Content-Type', 'application/octet-stream');
            const stream = fs.createReadStream(realPath);
            stream.pipe(res);
        } catch (e: any) {
            res.status(400).json(R.fail(e?.message || 'download failed'));
        }
    }

    @Post('upload')
    @UseInterceptors(FileInterceptor('file'))
    async upload(@UploadedFile() file: any, @Body() body: {path?: string}) {
        try {
            if (!file) throw new Error('file required');
            const targetDir = body?.path || '/';
            const fileName = file.originalname || path.basename(file.path || 'upload');
            const target = await this.fileService.getUploadTarget(targetDir, fileName);
            await fs.promises.rename(file.path, target);
            return R.ok({path: target, name: fileName, size: file.size});
        } catch (e: any) {
            return R.fail(e?.message || 'upload failed');
        }
    }
}
