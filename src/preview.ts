import { Recording } from './recording'

const dialog = document.querySelector<HTMLDialogElement>('#preview')!
const video = dialog.querySelector('video')!
const image = dialog.querySelector('img')!
const message = dialog.querySelector<HTMLElement>('#exportStatus')!
const progress = dialog.querySelector<HTMLElement>('#processing')!
const download = dialog.querySelector<HTMLButtonElement>('#download')!
const share = dialog.querySelector<HTMLButtonElement>('#share')!
const copy = dialog.querySelector<HTMLButtonElement>('#copy')!
const post = dialog.querySelector('textarea')!
const movie = dialog.querySelector<HTMLButtonElement>('#movie')!
const gif = dialog.querySelector<HTMLButtonElement>('#gif')!
const reopen = document.querySelector<HTMLButtonElement>('#lastRecording')!
const forget = dialog.querySelector<HTMLButtonElement>('#forget')!
const sound = document.querySelector<HTMLInputElement>('#sound')!

type LastRecording = {
  clip: Recording
  movie: Promise<Blob | null>
  filename: string
  interrupted: boolean
  gifFile?: File
  preferGif?: boolean
}

let last: LastRecording | undefined
let releasePreview: (() => void) | undefined

// A fast reopen can precede the previous dialog's queued close event.
// Release the old view before opening another, never while the new one is open.
dialog.addEventListener('close', () => {
  if (!dialog.open) releasePreview?.()
})
document.addEventListener('visibilitychange', () => {
  if (document.hidden) video.pause()
})

export function preview(clip: Recording, interrupted: boolean) {
  last?.clip.dispose()
  last = { clip, movie: clip.stop(), filename: 'punimochi-' + Date.now(), interrupted }
  reopen.hidden = false
  openPreview(last)
}

reopen.onclick = () => { if (last) openPreview(last) }
forget.onclick = () => {
  if (!last || !window.confirm('この録画を削除しますか？ 元に戻せません。')) return
  last.clip.dispose()
  last = undefined
  reopen.hidden = true
  dialog.close()
  document.getElementById('record')?.focus({ preventScroll: true })
}

function openPreview(saved: LastRecording) {
  releasePreview?.()
  const { clip, filename } = saved
  let movieURL = '', gifURL = ''
  let movieFile: File | undefined
  let selected: File | undefined
  let closed = false
  const text = '画像をもちもちにしてみた！ #punimochi'
  const url = location.origin + location.pathname
  post.value = text + (location.protocol === 'https:' ? '\n' + url : '')
  post.hidden = true
  dialog.querySelector<HTMLElement>('#interrupted')!.hidden = !saved.interrupted
  message.textContent = ''
  movie.hidden = true
  gif.hidden = false
  image.hidden = video.hidden = true
  share.hidden = true

  function pending(status: string) {
    progress.hidden = false
    progress.textContent = status
    movie.disabled = gif.disabled = download.disabled = share.disabled = true
    movie.setAttribute('aria-pressed', 'false')
    gif.setAttribute('aria-pressed', 'false')
  }

  function select(file: File) {
    const isVideo = file === movieFile
    saved.preferGif = !isVideo
    selected = file
    message.textContent = ''
    progress.hidden = true
    video.hidden = !isVideo
    image.hidden = isVideo
    gif.disabled = movie.disabled = download.disabled = share.disabled = false
    movie.setAttribute('aria-pressed', String(isVideo))
    gif.setAttribute('aria-pressed', String(!isVideo))
    share.hidden = !navigator.canShare?.({ files: [file] })
    if (isVideo && !document.hidden) void video.play().catch(() => { /* Native controls allow manual playback. */ })
    else video.pause()
  }

  async function showGif() {
    video.pause()
    video.hidden = true
    pending('GIFを作成中…')
    try {
      if (!saved.gifFile) {
        const result = await clip.gif(value => {
          progress.textContent = 'GIFを作成中… ' + value + '%'
        })
        if (closed) return
        saved.gifFile = new File([result], filename + '.gif', { type: result.type })
      }
      if (!gifURL) image.src = gifURL = URL.createObjectURL(saved.gifFile)
      select(saved.gifFile)
    } catch {
      if (closed) return
      if (movieFile) select(movieFile)
      else {
        gif.disabled = false
        progress.textContent = '「GIF」を押すともう一度試せます。'
      }
      message.textContent = 'GIFを作成できませんでした。録画は残っています。'
    }
  }

  pending('録画を準備中…')
  dialog.showModal()
  void saved.movie.then(blob => {
    if (closed) return
    if (!blob || !video.canPlayType(blob.type)) return showGif()
    const ext = blob.type === 'video/mp4' ? 'mp4' : 'webm'
    movieFile = new File([blob], filename + '.' + ext, { type: blob.type })
    movie.hidden = false
    movie.textContent = ext.toUpperCase()
    video.onerror = () => {
      if (closed) return
      movieFile = undefined
      movie.hidden = true
      if (!gif.disabled) void showGif()
    }
    video.muted = !clip.hasSound || !sound.checked
    video.src = movieURL = URL.createObjectURL(movieFile)
    if (saved.preferGif) void showGif()
    else select(movieFile)
  })

  movie.onclick = () => { if (movieFile) select(movieFile) }
  gif.onclick = showGif
  download.onclick = () => {
    if (!selected) return
    const link = document.createElement('a')
    link.href = selected === movieFile ? movieURL : gifURL
    link.download = selected.name
    link.target = '_blank'
    link.rel = 'noopener'
    document.body.append(link)
    link.click()
    link.remove()
    message.textContent = '保存先を確認してね。Xには保存したファイルを添付できます。'
  }
  share.onclick = async () => {
    if (!selected) return
    try {
      await navigator.share({ files: [selected], text: post.value })
    } catch (error) {
      if (!closed && !(error instanceof DOMException && error.name === 'AbortError')) {
        message.textContent = '共有できませんでした。保存してから投稿してね。'
      }
    }
  }
  copy.onclick = async () => {
    try {
      await navigator.clipboard.writeText(post.value)
      if (!closed) message.textContent = '投稿文をコピーしました。'
    } catch {
      if (closed) return
      post.hidden = false
      post.select()
      message.textContent = '下の投稿文を選択してコピーしてね。'
    }
  }
  releasePreview = () => {
    closed = true
    video.onerror = null
    video.pause()
    video.removeAttribute('src')
    video.load()
    image.removeAttribute('src')
    if (movieURL) URL.revokeObjectURL(movieURL)
    if (gifURL) URL.revokeObjectURL(gifURL)
    clip.cancelGif()
    movie.onclick = gif.onclick = download.onclick = share.onclick = copy.onclick = null
    releasePreview = undefined
  }
}
