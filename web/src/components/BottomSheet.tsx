/**
 * Compatibilité : `BottomSheet` est désormais un `ResponsiveDialog` (feuille sur mobile, dialogue centré
 * ≤ 560 px sur tablette et PC). Même API ; préférer `ResponsiveDialog` dans le nouveau code.
 */
export { ResponsiveDialog as BottomSheet, type ResponsiveDialogProps as BottomSheetProps } from './ResponsiveDialog';
