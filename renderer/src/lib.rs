pub mod interior;
pub mod math;
pub mod places;

/// Each Web Worker owns its instance and memory. All addresses refer to allocations in that instance.
#[no_mangle]
pub extern "C" fn reserve(bytes: usize) -> *mut u32 {
    let words = vec![0u32; (bytes + 3) / 4].into_boxed_slice();
    Box::into_raw(words) as *mut u32
}
#[no_mangle]
pub unsafe extern "C" fn release(ptr: *mut u32, bytes: usize) {
    drop(Box::from_raw(std::ptr::slice_from_raw_parts_mut(
        ptr,
        (bytes + 3) / 4,
    )))
}
