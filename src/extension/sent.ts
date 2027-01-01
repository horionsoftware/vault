/**
 * What leaves the browser once somebody uses Sync, in Mozilla's words, though nobody else can open it. Firefox asks the person before that. No browsing
 * activity: the locked file has the addresses of saved logins, and no visits.
 */
export const SENT: browser._manifest.OptionalDataCollectionPermission[] = ['authenticationInfo', 'personallyIdentifyingInfo', 'financialAndPaymentInfo']
