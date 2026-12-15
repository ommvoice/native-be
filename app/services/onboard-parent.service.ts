import { AppError } from '../shared/errors/app-error';
import { AuthService } from './auth.service';
import { ParentRepository } from '../repositories/parent.repository';
import { ChildRepository } from '../repositories/child.repository';
import { WishlistService } from './wishlist.service';
import type { OnboardParentDto } from '../dtos/onboard.dto';
import { getLocationForPostCode } from './postcode.service';
import { isPilotPostcode, OUTSIDE_PILOT_MESSAGE } from '../shared/config/pilot-area';

export class OnboardParentService {
  constructor(
    private readonly authService: AuthService,
    private readonly parentRepo: ParentRepository,
    private readonly childRepo: ChildRepository,
    private readonly wishlistService: WishlistService,
  ) {}

  /**
   * Creates the Cognito account (UNCONFIRMED — Cognito emails a 6-digit code) plus the parent,
   * children and default wishlists. No tokens: the app shows the verify-email screen, confirms the
   * code via POST /auth/verify-email, then logs in.
   */
  async create(dto: OnboardParentDto): Promise<{ id: string; sub: string; requiresVerification: true }> {
    // Pilot-area gate and postcode lookup — BEFORE register(), so a rejected sign-up never leaves a
    // login behind with no parent profile.
    if (dto.devonResidency === 'not_in_devon' || !isPilotPostcode(dto.postCode)) {
      throw new AppError(400, OUTSIDE_PILOT_MESSAGE);
    }

    const location = await getLocationForPostCode(dto.postCode);
    if (!location) throw new AppError(400, 'Could not resolve postcode coordinates');

    const { user, requiresVerification } = await this.authService.register(dto.email, dto.password);

    const parent = await this.parentRepo.create({
      firstNameOrNickName: dto.firstNameOrNickName,
      postCode:            dto.postCode,
      latitude:            String(location.latitude),
      longitude:           String(location.longitude),
      placeName:           location.placeName,
      searchRadius:        dto.searchRadius ?? 25,
      userId:              user.id,
      ...(dto.devonResidency ? { devonResidency: dto.devonResidency } : {}),
    });

    await Promise.all(
      dto.children.map(async (c) => {
        const child = await this.childRepo.create({
          parentId:               parent.id,
          nameOrNickName:         c.nameOrNickName,
          dateOfBirth:            c.dateOfBirth,
          variant:                "child",
          skillIds:               [],
          interestCategoryIds:    [],
          interestSubCategoryIds: [],
          interestTags:           [],
        });
        // Every child gets a wishlist named after them by default — same as ChildService.create().
        await this.wishlistService.createDefaultForChild(parent.id, child.id, child.nameOrNickName);
      }),
    );

    return { id: parent.id, sub: user.sub, requiresVerification };
  }
}
