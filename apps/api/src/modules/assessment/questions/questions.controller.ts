/// <reference types="multer" />
import { RequirePermissions } from '../../auth/decorators/require-permissions.decorator.js';
import {
Body,
Delete,
Get,
Param,
Patch,
Post,
Query,
UploadedFile,
UseInterceptors
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { AdminController } from '../../auth/decorators/admin-controller.decorator.js';
import { CreateQuestionDto } from './dto/create-question.dto.js';
import { UpdateQuestionDto } from './dto/update-question.dto.js';
import { AttachBankItemsDto, CreateBankQuestionDto, UpdateBankQuestionDto } from './dto/bank-question.dto.js';
import { QuestionsService } from './questions.service.js';

@AdminController('questions')
export class QuestionsController {
  constructor(private readonly questionsService: QuestionsService) {}

  @RequirePermissions('toeic.read')
  @Get('bank')
  listBank(@Query('kind') kind?: string, @Query('search') search?: string,
    @Query('part') part?: string, @Query('section') section?: string, @Query('page') page?: string) {
    return this.questionsService.listBank(kind === 'group' ? 'group' : 'question', search, Number(part), section, Number(page));
  }

  @RequirePermissions('toeic.read')
  @Get('bank/groups/:id')
  bankGroupDetail(@Param('id') id: string) {
    return this.questionsService.bankGroupDetail(id);
  }

  @RequirePermissions('toeic.create')
  @Post('bank/groups')
  createBankGroup(@Body('part') part: number, @Body('text') text: string, @Query('locale') locale?: string) {
    return this.questionsService.createBankGroup(part, text, locale);
  }

  @RequirePermissions('toeic.update')
  @Patch('bank/groups/:id')
  versionBankGroup(@Param('id') id: string, @Body('title') title: string,
    @Body('part') part: number, @Body('text') text?: string, @Query('locale') locale?: string) {
    return text === undefined
      ? this.questionsService.renameBankGroup(id, title)
      : this.questionsService.createBankGroup(part, text, locale, id);
  }

  @RequirePermissions('toeic.read')
  @Get('bank/:id')
  bankDetail(@Param('id') id: string) {
    return this.questionsService.bankDetail(id);
  }

  @RequirePermissions('toeic.import')
  @Post('bank/check-import')
  checkBankImport(@Body('part') part: number, @Body('questions') questions: unknown) {
    return this.questionsService.checkBankImport(part, questions);
  }

  @RequirePermissions('toeic.create')
  @Post('bank')
  createBankQuestion(@Body() body: CreateBankQuestionDto) {
    return this.questionsService.saveBankQuestion(body);
  }

  @RequirePermissions('toeic.update')
  @Patch('bank/:id')
  versionBankQuestion(@Param('id') id: string, @Body() body: UpdateBankQuestionDto) {
    return this.questionsService.saveBankQuestion(body, id);
  }

  @RequirePermissions('toeic.delete')
  @Delete('bank/:id')
  archiveBankQuestion(@Param('id') id: string) {
    return this.questionsService.archiveBankQuestion(id);
  }

  @RequirePermissions('toeic.create')
  @Post('exam/:examId/bank')
  attachFromBank(@Param('examId') examId: string, @Body() body: AttachBankItemsDto) {
    return this.questionsService.attachFromBank(examId, body);
  }

  @RequirePermissions('toeic.update')
  @Patch('exam/:examId/order')
  swapQuestionOrder(@Param('examId') examId: string, @Body('first') first: string, @Body('second') second: string) {
    return this.questionsService.swapQuestionOrder(examId, first, second);
  }

  @RequirePermissions('toeic.create')
  @Post()
  create(@Body() createQuestionDto: CreateQuestionDto) {
    return this.questionsService.create(createQuestionDto);
  }

  @RequirePermissions('toeic.import')
  @Post('exam/:examId/parse')
  @UseInterceptors(
    FileInterceptor('file', {
      limits: { fileSize: 25 * 1024 * 1024 } }),
  )
  parse(
    @Param('examId') examId: string,
    @Body() body: any,
    @UploadedFile() file?: Express.Multer.File,
  ) {
    return this.questionsService.parseQuestions(examId, body, file);
  }

  @RequirePermissions('toeic.import', 'toeic.create')
  @Post('exam/:examId/import')
  @UseInterceptors(
    FileInterceptor('file', {
      limits: { fileSize: 25 * 1024 * 1024 } }),
  )
  import(
    @Param('examId') examId: string,
    @Body() body: any,
    @UploadedFile() file?: Express.Multer.File,
  ) {
    return this.questionsService.importQuestions(examId, body, file);
  }

  @RequirePermissions('toeic.read')
  @Get('exam/:examId')
  findByExam(
    @Param('examId') examId: string,
    @Query('part') part?: number,
  ) {
    return this.questionsService.findByExam(examId, part);
  }

  @RequirePermissions('toeic.read')
  @Get('exam/:examId/passages')
  findPassagesByExam(@Param('examId') examId: string) {
    return this.questionsService.findPassagesByExam(examId);
  }

  @RequirePermissions('toeic.read')
  @Get('exam/:examId/passage-groups')
  findPassageGroupsByExam(@Param('examId') examId: string) {
    return this.questionsService.findPassagesByExam(examId);
  }

  @RequirePermissions('toeic.create')
  @Post('passage-groups')
  createPassageGroup(@Body() body: any) {
    return this.questionsService.createPassageGroup(body);
  }

  @RequirePermissions('toeic.update')
  @Patch('passage-groups/:id')
  updatePassageGroup(@Param('id') id: string, @Body() body: any) {
    return this.questionsService.updatePassageGroup(id, body);
  }

  @RequirePermissions('toeic.delete')
  @Delete('passage-groups/:id')
  deletePassageGroup(@Param('id') id: string) {
    return this.questionsService.removePassageGroup(id);
  }

  @RequirePermissions('toeic.create')
  @Post('passages')
  createPassage(@Body() body: any) {
    return this.questionsService.createPassage(body);
  }

  @RequirePermissions('toeic.update')
  @Patch('passages/:id')
  updatePassage(@Param('id') id: string, @Body() body: any) {
    return this.questionsService.updatePassage(id, body);
  }

  @RequirePermissions('toeic.delete')
  @Delete('passages/:id')
  deletePassage(@Param('id') id: string) {
    return this.questionsService.removePassage(id);
  }

  @RequirePermissions('toeic.read')
  @Get(':id')
  findOne(@Param('id') id: string) {
    return this.questionsService.findOne(id);
  }

  @RequirePermissions('toeic.update')
  @Patch(':id')
  update(
    @Param('id') id: string,
    @Body() updateQuestionDto: UpdateQuestionDto,
  ) {
    return this.questionsService.update(id, updateQuestionDto);
  }

  @RequirePermissions('toeic.delete')
  @Delete(':id')
  remove(@Param('id') id: string) {
    return this.questionsService.remove(id);
  }
}
