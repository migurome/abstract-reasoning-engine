/**
 * Psicometría: calibración de ítems, vigilancia y selección adaptativa.
 *
 * Vive en su propio paquete y no en el motor por la misma razón por la que el
 * motor no toca el disco: son dos disciplinas distintas. El motor sabe si un
 * ejercicio es CORRECTO —una propiedad demostrable de su estructura— y no puede
 * saber si es BUENO para una persona concreta, que es una propiedad empírica y
 * sólo se aprende de datos. Mezclarlas haría que el motor dejara de ser puro y
 * determinista, y que la psicometría heredara un modelo de figura que no necesita
 * para nada: aquí dentro un ítem es un identificador y una respuesta.
 */

export {
  ELO_CENTER, ELO_PER_LOGIT, eloToLogits, fisherInformation, fromElo,
  guessFloor, logitsToElo, probCorrect,
} from './model.js';
export type { ItemParams } from './model.js';

export { calibrate } from './calibrate.js';
export type {
  CalibrationOptions, CalibrationResult, ItemCalibration, Response,
} from './calibrate.js';

export { surveil, THRESHOLDS } from './surveillance.js';
export type {
  Flag, FlagCode, ItemSurveillance, ObservedAttempt, OptionStats, SurveillanceInput,
} from './surveillance.js';

export { effectiveParams, pickMostInformative, rankByInformation } from './select.js';
export type { Candidate, Scored, SelectionOptions } from './select.js';

export { crossValidate, fitBest, fitRidge, fitTrees } from './regress.js';
export type { FitReport, Matrix, Model, TreeOptions } from './regress.js';

export { choiceDesign, fitChoice, oddsRatios } from './choice.js';
export type {
  AlternativeDescription, ChoiceDesign, ChoiceModel, ChoiceObservation, ChoiceOptions,
} from './choice.js';

export { BIAS_Z, diagnose, MIN_OPPORTUNITIES } from './diagnose.js';
export type { ChoiceRecord, Diagnosis, LabelDiagnosis } from './diagnose.js';
