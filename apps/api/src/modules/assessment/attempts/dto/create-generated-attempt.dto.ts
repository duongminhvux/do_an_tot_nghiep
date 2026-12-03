import { IsIn } from 'class-validator';
import { GENERATED_TOEIC, type GeneratedToeicVariant } from '../generated-toeic.js';

export class CreateGeneratedAttemptDto {
  @IsIn(Object.keys(GENERATED_TOEIC))
  variant!: GeneratedToeicVariant;
}
