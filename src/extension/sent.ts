/** What leaves the browser once somebody uses Sync, in Mozilla's words, though nobody else can open it. Firefox asks the person before that. */
export const SENT: browser._manifest.OptionalDataCollectionPermission[] = ['authenticationInfo', 'personallyIdentifyingInfo', 'financialAndPaymentInfo', 'browsingActivity']
