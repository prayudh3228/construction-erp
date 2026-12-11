import { Module } from '@nestjs/common';
import { AccessModule } from '../access/access.module';
import { AuthModule } from '../auth/auth.module';
import { ENV } from '../config/config.module';
import { type Env } from '../config/env';
import { PartiesModule } from '../parties/parties.module';
import { ProjectsModule } from '../projects/projects.module';
import { SettingsModule } from '../settings/settings.module';
import { BoqService } from './boq.service';
import { DocumentSettingsService } from './document-settings.service';
import { BoqController, DocumentsController, IntakesController } from './documents.controller';
import { DocumentsService } from './documents.service';
import { FoldersService } from './folders.service';
import { IntakesService } from './intakes.service';
import { DOCUMENT_STORAGE, LocalDiskStorage, S3Storage } from './storage';
import { FileScanner } from './file-scanner';

/** Project intake, document folders and files, and the BOQ (Phase 7). */
@Module({
  imports: [AuthModule, AccessModule, PartiesModule, ProjectsModule, SettingsModule],
  controllers: [DocumentsController, IntakesController, BoqController],
  providers: [
    DocumentSettingsService,
    FoldersService,
    DocumentsService,
    IntakesService,
    FileScanner,
    BoqService,
    {
      provide: DOCUMENT_STORAGE,
      inject: [ENV],
      useFactory: (env: Env) =>
        env.DOCUMENT_STORAGE_DRIVER === 's3'
          ? new S3Storage(
              env.DOCUMENT_S3_ENDPOINT!,
              env.DOCUMENT_S3_BUCKET!,
              env.DOCUMENT_S3_REGION,
              env.DOCUMENT_S3_ACCESS_KEY!,
              env.DOCUMENT_S3_SECRET_KEY!,
            )
          : new LocalDiskStorage(env.DOCUMENT_STORAGE_DIR),
    },
  ],
  exports: [DocumentsService],
})
export class DocumentsModule {}
