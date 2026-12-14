// Import danh sách để tìm, lọc và ghép các phần tử metadata.
use aiken/collection/list
// Import hàm tạo tên CIP68.
use subvault/cip68
// Import kiểu datum CIP68.
use subvault/types.{CIP68}

// Giá trị mặc định của chu kỳ thanh toán (mili giây).
// Giá trị thực tế được truyền qua tham số validator subscription.
pub const default_cycle_milliseconds = 600_000
// Khoảng thời gian hợp lệ tối đa của transaction thu phí.
pub const maximum_validity_window = 120_000
// Mức phí gốc mặc định cho chu kỳ đầu hoặc chu kỳ Bronze.
// Giá trị thực tế được truyền qua tham số validator subscription.
pub const default_base_fee_lovelace = 10_000_000
// Số ADA tối thiểu mà vault thành viên phải giữ lại.
pub const minimum_vault_lovelace = 2_000_000

// Khóa metadata lưu ID thành viên.
const id_key = #"6d656d6265725f6964"
// Khóa metadata lưu số chu kỳ đã thanh toán.
const cycles_key = #"706169645f6379636c6573"
// Khóa metadata lưu thời điểm thu phí kế tiếp.
const next_charge_key = #"6e6578745f6368617267655f6174"
// Khóa metadata lưu tên thành viên.
const name_key = #"6e616d65"
// Khóa metadata lưu hình ảnh thành viên.
const image_key = #"696d616765"

// Tính phí của chu kỳ kế tiếp dựa trên số chu kỳ đã trả.
pub fn fee_for_next_cycle(base_fee: Int, paid_cycles: Int) -> Int {
  // Xác định số thứ tự của chu kỳ kế tiếp.
  let next_cycle = paid_cycles + 1
  // Hai chu kỳ đầu dùng mức phí cơ bản.
  if next_cycle <= 2 {
    base_fee
  // Chu kỳ 3 đến 5 giảm còn 90% phí gốc.
  } else if next_cycle <= 5 {
    base_fee * 90 / 100
  // Từ chu kỳ 6 trở đi giảm còn 80% phí gốc.
  } else {
    base_fee * 80 / 100
  }
}

// Xác định cấp thành viên theo số chu kỳ đã thanh toán.
pub fn tier_for_cycles(paid_cycles: Int) -> ByteArray {
  // Từ chu kỳ 6 trở đi cấp Gold.
  if paid_cycles >= 6 {
    #"476f6c64"
  // Từ chu kỳ 3 đến 5 cấp Silver.
  } else if paid_cycles >= 3 {
    #"53696c766572"
  // Hai chu kỳ đầu cấp Bronze.
  } else {
    #"42726f6e7a65"
  }
}

// Tính phần trăm giảm giá theo cấp thành viên.
pub fn discount_for_cycles(paid_cycles: Int) -> Int {
  // Cấp Gold được giảm 20%.
  if paid_cycles >= 6 {
    20
  // Cấp Silver được giảm 10%.
  } else if paid_cycles >= 3 {
    10
  // Cấp Bronze không được giảm giá.
  } else {
    0
  }
}

// Kiểm tra khoảng thời gian transaction thu phí hợp lệ.
pub fn valid_time_window(lower: Int, upper: Int, not_before: Int) -> Bool {
  // Lower không được trước thời điểm đến hạn, upper phải sau lower và đủ ngắn.
  and {
    lower >= not_before,
    upper > lower,
    upper - lower <= maximum_validity_window,
  }
}

// Tính thời điểm thu phí kế tiếp từ cuối khoảng validity.
pub fn next_due_time(upper: Int, cycle_milliseconds: Int) -> Int {
  // Cộng một chu kỳ vào thời điểm kết thúc hiện tại.
  upper + cycle_milliseconds
}

// Lấy giá trị metadata theo khóa đã chỉ định.
pub fn metadata_value(metadata: CIP68, key: ByteArray) -> Data {
  // Chuyển khóa bytearray sang kiểu Data để so sánh trong metadata.
  let data_key: Data = key
  // Tìm cặp metadata có khóa trùng khớp và lấy giá trị.
  expect Some(Pair(_, value)) =
    metadata.metadata
      |> list.find(fn(Pair(item_key, _)) { item_key == data_key })
  // Trả về giá trị tìm được.
  value
}

// Lấy giá trị metadata dưới dạng số nguyên.
pub fn metadata_int(metadata: CIP68, key: ByteArray) -> Int {
  // Ép kiểu giá trị tìm được thành Int.
  expect value: Int = metadata_value(metadata, key)
  // Trả về số nguyên.
  value
}

// Tạo datum CIP68 cho một thành viên.
// Chỉ giữ các trường thực sự được dùng: ID, số chu kỳ, hạn kế tiếp, tên, ảnh.
pub fn member_metadata(
  member_id: Int,
  paid_cycles: Int,
  next_charge_at: Int,
) -> CIP68 {
  // Chuyển ID thành viên sang Data.
  let id: Data = member_id
  // Chuyển số chu kỳ đã trả sang Data.
  let cycles: Data = paid_cycles
  // Chuyển thời điểm thu phí kế tiếp sang Data.
  let due: Data = next_charge_at
  // Tạo tên thành viên từ ID.
  let name: Data = cip68.member_name(member_id)
  // Gán URI hình ảnh mặc định cho thành viên.
  let image: Data = #"697066733a2f2f7375627661756c742d6d656d626572"
  // Chuyển khóa ID thành viên sang Data.
  let id_data: Data = id_key
  // Chuyển khóa số chu kỳ sang Data.
  let cycles_data: Data = cycles_key
  // Chuyển khóa thời điểm đến hạn sang Data.
  let next_charge_data: Data = next_charge_key
  // Chuyển khóa tên sang Data.
  let name_data: Data = name_key
  // Chuyển khóa hình ảnh sang Data.
  let image_data: Data = image_key
  // Trả về datum thành viên phiên bản 1.
  CIP68 {
    metadata: [
      Pair(id_data, id),
      Pair(cycles_data, cycles),
      Pair(next_charge_data, due),
      Pair(name_data, name),
      Pair(image_data, image),
    ],
    version: 1,
  }
}

// Cập nhật datum thành viên sau khi thu phí thành công.
// Lọc một lần rồi ghép các giá trị mới để giảm ExUnits.
pub fn update_after_charge(
  metadata: CIP68,
  paid_cycles: Int,
  next_charge_at: Int,
) -> CIP68 {
  // Chuyển các khóa cần cập nhật sang Data.
  let cycles_data: Data = cycles_key
  let next_charge_data: Data = next_charge_key
  // Loại bỏ một lần các trường sẽ được thay thế.
  let kept = list.filter(metadata.metadata, fn(Pair(item_key, _)) {
    item_key != cycles_data && item_key != next_charge_data
  })
  // Chuyển giá trị mới sang Data.
  let cycles: Data = paid_cycles
  let due: Data = next_charge_at
  // Ghép các giá trị mới vào datum trong một lần duy nhất.
  CIP68 {
    metadata: list.concat(kept, [Pair(cycles_data, cycles), Pair(next_charge_data, due)]),
    version: metadata.version,
  }
}

// Kiểm tra chuyển trạng thái datum sau một lần thu phí.
pub fn valid_charge_datum_transition(
  current: CIP68,
  next: CIP68,
  lower: Int,
  upper: Int,
  cycle_milliseconds: Int,
) -> Bool {
  // Đọc số chu kỳ hiện tại từ datum.
  let paid_cycles =
    metadata_int(current, cycles_key)
  // Đọc thời điểm đến hạn hiện tại.
  let due_at =
    metadata_int(current, next_charge_key)
  // Yêu cầu thời gian hợp lệ và datum kế tiếp đúng với trạng thái mong đợi.
  and {
    valid_time_window(lower, upper, due_at),
    next == update_after_charge(
      current,
      paid_cycles + 1,
      next_due_time(upper, cycle_milliseconds),
    ),
  }
}

// Kiểm tra provider nhận tối thiểu phí đăng ký kỳ đầu.
// Dùng >= để change ADA quay về provider không làm hỏng giao dịch.
pub fn subscription_fee_covers_base(base_fee: Int, provider_paid: Int) -> Bool {
  // Chấp nhận trả đúng hoặc nhiều hơn phí gốc.
  provider_paid >= base_fee
}

// Kiểm tra chu kỳ 1 dùng đúng mức phí gốc.
test first_subscription_charge_uses_base_fee() {
  // Chu kỳ 1 phải có phí bằng base fee.
  fee_for_next_cycle(default_base_fee_lovelace, 1) == 10_000_000
}

// Kiểm tra chu kỳ thứ ba dùng 90% phí gốc.
test third_paid_cycle_uses_silver_price() {
  // Chu kỳ 2 đã trả thì chu kỳ kế tiếp phải có phí 9_000_000 lovelace.
  fee_for_next_cycle(default_base_fee_lovelace, 2) == 9_000_000
}

// Kiểm tra chu kỳ thứ sáu dùng 80% phí gốc.
test sixth_paid_cycle_uses_gold_price() {
  // Chu kỳ 5 đã trả thì chu kỳ kế tiếp phải có phí 8_000_000 lovelace.
  fee_for_next_cycle(default_base_fee_lovelace, 5) == 8_000_000
}

// Kiểm tra mức phí thay đổi đúng khi tham số hóa base fee.
test base_fee_parameter_scales_tiers() {
  // Với base 20 ADA, các mức phí phải là 20/18/16 ADA.
  fee_for_next_cycle(20_000_000, 1) == 20_000_000
    && fee_for_next_cycle(20_000_000, 2) == 18_000_000
    && fee_for_next_cycle(20_000_000, 5) == 16_000_000
}

// Kiểm tra cấp Bronze bao phủ hai chu kỳ đầu.
test bronze_tier_covers_first_two_cycles() {
  // Chu kỳ 1 và 2 đều phải là Bronze.
  tier_for_cycles(1) == #"42726f6e7a65"
    && tier_for_cycles(2) == #"42726f6e7a65"
}

// Kiểm tra cấp Silver bao phủ chu kỳ 3 đến 5.
test silver_tier_covers_cycles_three_to_five() {
  // Chu kỳ 3 và 5 đều phải là Silver.
  tier_for_cycles(3) == #"53696c766572"
    && tier_for_cycles(5) == #"53696c766572"
}

// Kiểm tra cấp Gold bắt đầu từ chu kỳ 6.
test gold_tier_starts_at_cycle_six() {
  // Chu kỳ 6 phải là Gold.
  tier_for_cycles(6) == #"476f6c64"
}

// Kiểm tra mức giảm giá khớp với từng cấp.
test discounts_match_membership_tiers() {
  // Bronze không giảm giá.
  discount_for_cycles(1) == 0
    && discount_for_cycles(2) == 0
    && discount_for_cycles(3) == 10
    && discount_for_cycles(5) == 10
    && discount_for_cycles(6) == 20
}

// Kiểm tra cửa sổ thời gian chấp nhận đúng tại biên đến hạn.
test validity_window_accepts_due_boundary() {
  // Lower bằng thời điểm đến hạn phải được chấp nhận.
  valid_time_window(600_000, 660_000, 600_000)
}

// Kiểm tra cửa sổ thời gian từ chối charge quá sớm.
test validity_window_rejects_early_charge() {
  // Lower trước thời điểm đến hạn phải bị từ chối.
  !valid_time_window(599_999, 660_000, 600_000)
}

// Kiểm tra cửa sổ thời gian từ chối khoảng không giới hạn hoặc quá rộng.
test validity_window_rejects_unbounded_or_wide_intervals() {
  // Khoảng 120_001 ms và khoảng bằng 0 đều phải bị từ chối.
  !valid_time_window(600_000, 720_001, 600_000)
    && !valid_time_window(600_000, 600_000, 600_000)
}

// Kiểm tra thời điểm đến hạn kế tiếp tính từ cửa sổ thực tế.
test next_charge_slides_from_the_actual_charge_window() {
  // Upper 660_000 cộng một chu kỳ phải bằng 1_260_000.
  next_due_time(660_000, default_cycle_milliseconds) == 1_260_000
}

// Kiểm tra phí đăng ký chấp nhận trả đúng hoặc thừa.
test subscription_fee_accepts_exact_or_overpayment() {
  // Trả đúng và trả thừa đều hợp lệ; trả thiếu bị từ chối.
  subscription_fee_covers_base(default_base_fee_lovelace, default_base_fee_lovelace)
    && subscription_fee_covers_base(default_base_fee_lovelace, default_base_fee_lovelace + 1)
    && !subscription_fee_covers_base(default_base_fee_lovelace, default_base_fee_lovelace - 1)
}

// Kiểm tra charge chỉ thay đổi đúng các trường cần thiết.
test charge_datum_changes_once_and_preserves_member_identity() {
  // Tạo datum thành viên hiện tại.
  let current = member_metadata(12, 2, 600_000)
  // Cập nhật datum sau charge.
  let next = update_after_charge(current, 3, 1_260_000)
  // ID và tên phải giữ nguyên, chu kỳ và hạn phải cập nhật.
  metadata_int(next, id_key) == 12
    && metadata_int(next, cycles_key) == 3
    && metadata_int(next, next_charge_key) == 1_260_000
    && metadata_value(next, name_key) == metadata_value(current, name_key)
}

// Kiểm tra datum member không còn chứa các trường bị loại bỏ.
test member_datum_omits_unused_fields() {
  // Tạo datum thành viên.
  let datum = member_metadata(1, 1, 600_000)
  // Khóa các trường bị loại bỏ, chuyển sang Data để so sánh.
  let owner_key: Data = #"6f776e6572"
  let kind_key: Data = #"6b696e64"
  let tier_key: Data = #"74696572"
  let discount_key: Data = #"646973636f756e745f70657263656e74"
  // Không được chứa owner, kind, tier hay discount.
  !list.any(datum.metadata, fn(Pair(key, _)) {
    key == owner_key
      || key == kind_key
      || key == tier_key
      || key == discount_key
  })
}
