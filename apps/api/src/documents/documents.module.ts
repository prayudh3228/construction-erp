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
import { DOCUMENT_STORAGE, LocalDiskStorage } from './storage';

/** Project intake, document folders and files, and the BOQ (Phase 7). */
@Module({
  imports: [AuthModule, AccessModule, PartiesModule, ProjectsModule, SettingsModule],
  controllers: [DocumentsController, IntakesController, BoqController],
  providers: [
    DocumentSettingsService,
    FoldersService,
    DocumentsService,
    IntakesService,
    BoqService,
    {
      provide: DOCUMENT_STORAGE,
      inject: [ENV],
      useFactory: (env: Env) => new LocalDiskStorage(env.DOCUMENT_STORAGE_DIR),
    },
  ],
})
export class DocumentsModule {}
