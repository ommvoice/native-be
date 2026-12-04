import * as yup from 'yup';
import { slugArray } from './limits';

export const updateSearchRadiusSchema = yup.object({
  searchRadius: yup.number().min(1).max(200).required('searchRadius is required'),
}).required();

export const updateAnalyticsSchema = yup.object({
  analyticsEnabled: yup.boolean().strict().required('analyticsEnabled is required'),
}).required();

export const updateParentInterestsSchema = yup.object({
  interestCategoryIds:    slugArray().required().default([]),
  interestSubCategoryIds: slugArray().required().default([]),
}).required();
