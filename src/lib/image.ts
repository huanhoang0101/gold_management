/** Thu nhỏ ảnh (tối đa 1280px, JPEG) để gửi cho AI nhanh và tiết kiệm dữ liệu. */
export async function shrinkImage(file: File, maxSide = 1280, quality = 0.8): Promise<{ base64: string; mime: string; preview: string }> {
  const bmp = await createImageBitmap(file)
  const scale = Math.min(1, maxSide / Math.max(bmp.width, bmp.height))
  const w = Math.round(bmp.width * scale)
  const h = Math.round(bmp.height * scale)
  const canvas = document.createElement('canvas')
  canvas.width = w
  canvas.height = h
  canvas.getContext('2d')!.drawImage(bmp, 0, 0, w, h)
  bmp.close?.()
  const dataUrl = canvas.toDataURL('image/jpeg', quality)
  return { base64: dataUrl.split(',')[1], mime: 'image/jpeg', preview: dataUrl }
}
