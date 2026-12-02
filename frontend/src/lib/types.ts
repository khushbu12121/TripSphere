export type SearchItem = {
  id: string; slug: string; name: string; city: string; state?: string; country: string; propertyType: string;
  starRating: number; guestRating: string; reviewCount: number; amenities: string[]; coverImage?: string;
  minNightlyPrice: string; availableUnits: number; bookableRoomTypes: number; score: number | null; summary: string;
};
export type RatePlan = { id: string; name: string; description: string; isRefundable: boolean; discountPct: string; extraPerNight: string; breakfastIncluded: boolean; minNights: number };
export type RoomType = { id: string; name: string; description: string; bedType: string; sizeSqm: number; maxGuests: number; baseOccupancy: number; basePrice: string; extraGuestFee: string; amenities: string[]; imageUrl?: string; ratePlans: RatePlan[] };
export type Property = {
  id: string; slug: string; name: string; description: string; propertyType: string; city: string; state?: string; country: string; address: string;
  latitude?: string; longitude?: string; starRating: number; guestRating: string; reviewCount: number; amenities: string[];
  checkInTime: string; checkOutTime: string; cancellationPolicy: { freeCancelHours: number; lateCancelFeePct: string };
  images: { id: string; url: string; alt: string }[]; roomTypes: RoomType[];
};
export type Quote = {
  nightly: { date: string; base_rate: string; season: string | null; seasonal_multiplier: string; occupancy_adjustment_pct: string; rate: string }[];
  room_subtotal: string; extra_guest_total: string; plan_extras_total: string; subtotal: string;
  discounts: { code: string; label: string; amount: string }[]; discount_total: string; taxable_amount: string;
  tax: { label: string; rate_pct: string; amount: string }; total: string; average_nightly_rate: string; nights: number; units: number; guests: number;
  pricing_source?: string; warnings?: string[];
};
export type Reservation = {
  id: string; reference: string; status: string; holdId?: string; checkIn: string; checkOut: string; nights: number; guestsCount: number; units: number;
  currency: string; subtotal: string; discountTotal: string; taxTotal: string; totalAmount: string; priceBreakdown: Quote; isRefundable: boolean;
  specialRequests?: string; createdAt: string; confirmedAt?: string; cancelledAt?: string;
  property: { id: string; name: string; slug: string; city: string; country: string; address: string; latitude?: string; longitude?: string; coverImage?: string; checkInTime: string; checkOutTime: string; freeCancelHours: number; lateCancelFeePct: string };
  roomType: { id: string; name: string; imageUrl?: string }; ratePlan: { id: string; name: string; breakfastIncluded: boolean };
  traveler?: { id: string; name: string; email: string };
  guests: { firstName: string; lastName: string; email?: string; phone?: string; isPrimary: boolean }[];
  payments: { id: string; amount: string; status: string; provider: string; providerRef?: string; cardBrand?: string; cardLast4?: string; failureCode?: string; failureMessage?: string; createdAt: string }[];
  refunds: { id: string; amount: string; status: string; reason: string; providerRef?: string; failureMessage?: string; createdAt: string; updatedAt: string }[];
  cancellation: null | { id: string; status: string; reason: string; fee: string; refundAmount: string; resolutionNote?: string; createdAt: string; processedAt?: string };
  itinerary: { id: string; itineraryId: string; type: string; title: string; startsAt: string; location?: string; notes?: string }[];
  history?: { id: number; action: string; metadata: any; created_at: string; actor_name?: string; actor_role?: string }[];
  allowedTransitions?: string[];
};
