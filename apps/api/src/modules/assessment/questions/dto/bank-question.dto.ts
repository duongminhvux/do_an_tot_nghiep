import { OmitType, PartialType } from '@nestjs/mapped-types';
import { ArrayNotEmpty, ArrayUnique, IsOptional, IsUUID } from 'class-validator';
import { CreateQuestionDto } from './create-question.dto.js';

export class CreateBankQuestionDto extends OmitType(CreateQuestionDto, [
  'examId', 'passageGroupId', 'passageId', 'isActive', 'order',
] as const) {}

export class UpdateBankQuestionDto extends PartialType(CreateBankQuestionDto) {}

export class AttachBankItemsDto {
  @IsOptional()
  @ArrayNotEmpty()
  @ArrayUnique()
  @IsUUID('4', { each: true })
  questionIds?: string[];

  @IsOptional()
  @ArrayNotEmpty()
  @ArrayUnique()
  @IsUUID('4', { each: true })
  groupIds?: string[];
}
