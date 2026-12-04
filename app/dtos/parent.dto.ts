export interface UpdateSearchRadiusDto {
  searchRadius: number;
}

export interface UpdateAnalyticsDto {
  analyticsEnabled: boolean;
}

export interface UpdateParentInterestsDto {
  interestCategoryIds: string[];
  interestSubCategoryIds: string[];
}
