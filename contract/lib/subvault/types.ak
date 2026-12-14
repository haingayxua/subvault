// Import hàm băm khóa xác minh dùng để định danh tính chủ sở hữu.
use aiken/crypto.{VerificationKeyHash}

// Định nghĩa datum CIP68 gồm metadata và phiên bản schema.
pub type CIP68 {
  CIP68 {
    // Lưu các cặp khóa và giá trị metadata dưới dạng Data.
    metadata: Pairs<Data, Data>,
    // Lưu phiên bản schema để validator kiểm tra tương thích.
    version: Int,
  }
}

// Định nghĩa các hành động có thể thực hiện trên vault thành viên.
// Subscribe không còn nằm ở đây vì đăng ký chỉ chạy một lần ở nhánh mint.
pub type VaultRedeemer {
  // Nạp thêm ADA vào vault hiện có.
  TopUp
  // Yêu cầu thu phí chu kỳ cho thành viên.
  Charge
  // Hủy thành viên và hoàn trả tài sản.
  Cancel
}

// Định nghĩa các hành động mint/burn cho cặp token CIP68.
pub type MintRedeemer {
  // Mint cặp token reference/user cho owner được chỉ định.
  MintPair { owner: VerificationKeyHash }
  // Burn cặp token reference/user hiện có.
  BurnPair
}

// Redeemer dùng khi mint registry. Seed UTxO đã là tham số validator
// nên redeemer không cần truyền lại seed.
pub type RegistryMintRedeemer {
  MintRegistry
}

// Redeemer dùng khi spend registry để cập nhật số đếm.
pub type RegistrySpendRedeemer {
  UpdateRegistry
}

// Định nghĩa redeemer dùng cho quy trình thu phí hàng loạt.
pub type BatchRedeemer {
  // Thu phí cho toàn bộ vault thành viên trong transaction.
  BatchCollect
}
